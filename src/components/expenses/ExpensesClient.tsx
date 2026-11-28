"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Expense, ExpensePeriod } from "@/lib/expenses";
import type { RecurringSummary } from "@/lib/recurringExpenses";
import type { ExpenseCategory, PaymentMethod, StaffAccount } from "@/lib/settings";
import { BarBreakdown, type BreakdownSlice } from "@/components/charts/BarBreakdown";
import { LineChart } from "@/components/charts/LineChart";
import { CHART_COLORS, EXPENSE_PALETTE } from "@/lib/chartPalette";
import { CalendarDays, CreditCard, Plus, Repeat, Tags, Trash2, UserRound } from "lucide-react";
import { expenseCategoryIconElement } from "@/lib/icons";
import { formatOrderDate } from "@/lib/orderTypes";
import { currencyExact as currency } from "@/lib/money";
import { EditableCell } from "@/components/orders/EditableCell";
import { FilterDropdown, SelectDropdown } from "@/components/orders/Dropdown";
import { FigureTile } from "@/components/FigureTile";
import { useIsMobile } from "@/components/useMediaQuery";
import { ExpensesMobileList } from "./ExpensesMobileList";
import { PageSearch, matchesSearch } from "@/components/SearchInput";
import { UndoToast, useUndoToast } from "@/components/UndoToast";
import { sendWrite } from "@/components/saveError";
import { ExpenseFormModal } from "./ExpenseFormModal";
import { useVatView } from "@/components/VatViewContext";
import { EmptyState } from "@/components/EmptyState";
import { FoldButton, PaneRail, RAIL_WIDTH } from "@/components/PaneFold";
import { writePrefCookie } from "@/lib/prefCookie";
import {
  EXPENSE_PANES_COOKIE,
  serializeCollapsedPanes,
  type ExpensePane,
} from "@/lib/paneFolds";
import { notify } from "@/components/Notices";

/**
 * Amounts carry their agorot when they have any — ₪12,344.67 — and drop
 * the ".00" when they don't, so a column of round numbers stays quiet.
 * In `lib/money` beside the app's other formatter, so the phone's card
 * list writes an amount exactly as this page's rows do.
 */

export function ExpensesClient({
  periods,
  categories,
  paymentMethods,
  staff,
  vatRate,
  recurring,
  collapsedPanes,
  openedPanes,
}: {
  periods: ExpensePeriod[];
  categories: ExpenseCategory[];
  paymentMethods: PaymentMethod[];
  staff: StaffAccount[];
  /** Today's VAT rate, stamped onto a new expense. */
  vatRate: number;
  /** What the costs marked "repeats monthly" come to — see recurringExpenses.ts. */
  recurring: RecurringSummary;
  /** Folded when the page loaded, read from the cookie — see paneFolds.ts. */
  collapsedPanes: ExpensePane[];
  /** Opened on purpose, overriding the narrow window's auto-fold. */
  openedPanes: ExpensePane[];
}) {
  const router = useRouter();
  const defaultPeriod = periods.find((p) => p.key !== "general" && p.entries.length > 0)?.key ?? periods[0]?.key;
  const [selectedKey, setSelectedKey] = useState<string>(defaultPeriod ?? "general");
  const [adding, setAdding] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  /** Empty means every category — the same default the Orders filters use. */
  const [categoryFilter, setCategoryFilter] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  /** The header's search opened from its folded button — see SearchInput. */
  const [searchOpen, setSearchOpen] = useState(false);
  const needle = query.trim();
  const undoToast = useUndoToast();
  const [collapsed, setCollapsed] = useState<Set<ExpensePane>>(() => new Set(collapsedPanes));
  const [opened, setOpened] = useState<Set<ExpensePane>>(() => new Set(openedPanes));

  /**
   * Fold a side pane away, or bring it back.
   *
   * Written straight to the cookie rather than through a route and a
   * `router.refresh()`: nothing on the server depends on this — the page
   * only reads it to decide what to paint first — so re-rendering the page
   * to change a grid template would cost a round trip for nothing.
   */
  function setPane(pane: ExpensePane, fold: boolean) {
    const nextFolded = new Set(collapsed);
    const nextOpened = new Set(opened);
    if (fold) {
      nextFolded.add(pane);
      nextOpened.delete(pane);
    } else {
      nextFolded.delete(pane);
      nextOpened.add(pane);
    }
    setCollapsed(nextFolded);
    setOpened(nextOpened);
    writePrefCookie(EXPENSE_PANES_COOKIE, serializeCollapsedPanes(nextFolded, nextOpened));
  }

  const period = periods.find((p) => p.key === selectedKey) ?? periods[periods.length - 1];
  // Per expense, not per total: a receipt from an unregistered supplier
  // carries no VAT, so a month holding both has no single divisor.
  const { forExpense, label: vatLabel, view } = useVatView();

  /**
   * The rows on screen: this period, narrowed by the category filter and
   * by whatever is typed in the search box.
   *
   * Search covers the supplier, what was bought and the category — the
   * three things an expense is remembered by. It narrows the charts and
   * the total with it, deliberately: the figures beside the list describe
   * the list, and a total that ignored the search would state a period
   * nobody was looking at.
   */
  const entries = useMemo(
    () =>
      (period?.entries ?? []).filter(
        (entry) =>
          (categoryFilter.size === 0 || categoryFilter.has(entry.categoryName)) &&
          matchesSearch(query, [entry.business, entry.note, entry.categoryName]),
      ),
    [period, categoryFilter, query],
  );

  const slices: BreakdownSlice[] = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const entry of entries) {
      totals[entry.categoryName] = (totals[entry.categoryName] ?? 0) + forExpense(entry);
    }
    return Object.entries(totals).map(([label, value], i) => ({
      label,
      value,
      color: EXPENSE_PALETTE[i % EXPENSE_PALETTE.length],
    }));
  }, [entries, forExpense]);

  // Counted before the filter is applied, so a category's number doesn't
  // vanish the moment you filter to another one.
  const countByCategory = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of period?.entries ?? []) {
      counts.set(entry.categoryName, (counts.get(entry.categoryName) ?? 0) + 1);
    }
    return counts;
  }, [period]);

  const total = entries.reduce((sum, entry) => sum + forExpense(entry), 0);

  /** The five that account for most of the period, biggest first. */
  const biggest = useMemo(
    () => [...entries].sort((a, b) => forExpense(b) - forExpense(a)).slice(0, 5),
    [entries, forExpense],
  );

  /**
   * The period's spend as it accumulates, one point per day that has an
   * expense on it. Cumulative rather than daily: what a period is asked is
   * how fast it is adding up, and most days are simply empty.
   */
  const cumulative = useMemo(() => {
    const byDay = new Map<string, number>();
    for (const entry of entries) {
      if (!entry.date) continue;
      byDay.set(entry.date, (byDay.get(entry.date) ?? 0) + forExpense(entry));
    }
    const days = [...byDay.keys()].sort();
    const values: number[] = [];
    for (const day of days) {
      values.push((values.at(-1) ?? 0) + (byDay.get(day) ?? 0));
    }
    return { labels: days.map((day) => formatOrderDate(day)), values };
  }, [entries, forExpense]);
  const editing = editingKey === null ? null : (entries.find((entry) => entry.key === editingKey) ?? null);

  function refresh() {
    router.refresh();
  }

  /**
   * Deletes, and offers the way back — see batchDelete on the Orders page
   * for why the confirmation went away with it: the row is put aside, not
   * destroyed, so an Undo afterwards is both truer and less in the way
   * than a dialog in front of every delete.
   */
  async function deleteEntry(key: string) {
    const { error } = await sendWrite("expense", `/api/expenses/${key}`, { method: "DELETE" });
    refresh();
    // No Undo offered for a delete that did not happen.
    if (error) {
      notify(error);
      return;
    }
    undoToast.show("Expense deleted", async () => {
      const { error: undoError } = await sendWrite("expense", `/api/expenses/${key}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restore: true }),
      });
      if (undoError) notify(undoError);
      refresh();
    });
  }

  /**
   * One field of one expense, sent as a whole row.
   *
   * The route takes a complete `ExpenseInput`, so an inline edit merges its
   * one change into everything else the row already holds rather than
   * needing a partial-update path of its own.
   */
  async function patch(entry: Expense, change: Partial<Record<string, unknown>>) {
    const { error: failure } = await sendWrite("expense", `/api/expenses/${entry.key}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        // The version this row was rendered from, so an edit built on a
        // stale page is refused rather than written over someone else's.
        expectedUpdatedAt: entry.updatedAt,
        date: entry.date,
        categoryId: entry.categoryId,
        amount: entry.amount,
        paymentMethodId: entry.paymentMethodId,
        staffId: entry.staffId,
        business: entry.business,
        note: entry.note,
        vatMode: entry.vatMode,
        vatRate: entry.vatRate,
        // Not editable from the row, and listed here for exactly that
        // reason: this sends a *whole* row, so a field left out of it is a
        // field silently cleared. Correcting an amount would otherwise
        // cancel the repeat.
        recurring: entry.recurring,
        ...change,
      }),
    });
    if (failure) notify(failure);
    refresh();
  }

  const periodsFolded = collapsed.has("periods");
  const chartsFolded = collapsed.has("charts");
  /**
   * Where nobody has said either way, the window decides (v0.104.2): below
   * 1360px the charts give their width to the list, and below 1200px the
   * periods do too — the list's header and columns need it more. Done in
   * CSS — each folded pane's rail and the pane itself are both rendered and
   * each hidden at the other's width, and the grid template switches
   * through three custom properties — so the first paint is already right,
   * which a width read in the browser could not be.
   */
  const chartsAuto = !chartsFolded && !opened.has("charts");
  const periodsAuto = !periodsFolded && !opened.has("periods");
  const track = (folded: boolean, open: string) => (folded ? RAIL_WIDTH : open);
  /*
    On a phone this page is the list and nothing else. The two flanks are
    not *rendered* rather than hidden in CSS — a `BarBreakdown`, a
    `LineChart` and a list of periods built for a screen that will never
    show them — which is the same call the Orders table's is, and the only
    one available for the grid template, since that is computed at runtime
    into an inline style CSS cannot reach.
  */
  const mobile = useIsMobile();

  /*
   * One empty state for the rows and the phone's cards, worded by why the
   * list is empty so its button turns the right knob — see `EmptyState`.
   */
  const ghostButton = "press rounded-xl bg-card px-4 py-2 text-sm font-semibold text-ink shadow-[inset_0_0_0_1px_var(--color-line)]";
  const emptyState = needle ? (
    <EmptyState
      title={`Nothing matches “${needle}”`}
      hint="Search looks through the business, the description, the category and who paid."
      actions={<button onClick={() => setQuery("")} className={ghostButton}>Clear search</button>}
    />
  ) : categoryFilter.size > 0 ? (
    <EmptyState
      title="Nothing in those categories"
      hint="No expense this period sits in the categories picked above."
      actions={<button onClick={() => setCategoryFilter(new Set())} className={ghostButton}>Show every category</button>}
    />
  ) : (
    <EmptyState
      title="No expenses this period"
      hint="A receipt in hand? Log it now and it lands in this month’s figures straight away."
      actions={
        <button onClick={() => setAdding(true)} className="press rounded-xl bg-black px-4 py-2 text-sm font-semibold text-cream">
          + Add expense
        </button>
      }
    />
  );

  return (
    // The breakdown pane gives up width to the list: its bars read fine
    // narrow, and the list is where every column had to fight for room.
    // Either flank folds to a rail, and the middle takes what it leaves —
    // the template is computed rather than written as a class, because
    // Tailwind cannot generate one that changes at runtime.
    <div
      className="grid gap-6 [grid-template-columns:var(--cols)] max-md:block min-[1200px]:[grid-template-columns:var(--cols-mid)] min-[1360px]:[grid-template-columns:var(--cols-wide)]"
      style={
        mobile
          ? undefined
          : ({
              "--cols": `${track(periodsFolded || periodsAuto, "200px")} 2.2fr ${track(chartsFolded || chartsAuto, "0.85fr")}`,
              "--cols-mid": `${track(periodsFolded, "200px")} 2.2fr ${track(chartsFolded || chartsAuto, "0.85fr")}`,
              "--cols-wide": `${track(periodsFolded, "200px")} 2.2fr ${track(chartsFolded, "0.85fr")}`,
            } as React.CSSProperties)
      }
    >
      <UndoToast offer={undoToast.offer} onDismiss={undoToast.dismiss} />
      {!mobile && periodsAuto && (
        <div className="flex min-[1200px]:hidden">
          <PaneRail label={period?.label ?? "Periods"} side="left" onExpand={() => setPane("periods", false)} />
        </div>
      )}
      {!mobile &&
        (periodsFolded ? (
        <PaneRail label={period?.label ?? "Periods"} side="left" onExpand={() => setPane("periods", false)} />
      ) : (
        <section className={`min-w-0 rounded-card border border-line bg-card p-4 ${periodsAuto ? "max-[1199px]:hidden" : ""}`}>
          <div className="flex items-center justify-between gap-1 px-2">
            <h2 className="font-display text-base font-bold text-ink">Periods</h2>
            <FoldButton side="left" title="Fold the periods away" onClick={() => setPane("periods", true)} />
          </div>
          <ul className="mt-2 flex flex-col gap-1">
            {periods.map((p) => (
              <li key={p.key}>
                <button
                  onClick={() => setSelectedKey(p.key)}
                  className={`hover-line flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm ${
                    selectedKey === p.key ? "bg-black text-cream" : "text-ink"
                  }`}
                >
                  <span>{p.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        ))}

      {/* No card on a phone: the expense cards *are* the content, and a
          card of cards is one border too many. */}
      <section className="@container min-w-0 rounded-card border border-line bg-card p-6 max-md:border-0 max-md:bg-transparent max-md:p-0">
        {/*
          The figures lead on a phone, above the filters (v0.82 — the same
          order the Orders page took in v0.81): what the period came to is
          what the page is opened for, and the chips are what you reach for
          after. The total takes the wide tile, its VAT convention under it,
          and the monthly repeats get a tile of their own only where there
          are any.
        */}
        <div className={`grid gap-2 md:hidden ${recurring.series > 0 ? "grid-cols-2" : "grid-cols-1"}`}>
          {/* No count tile (v0.104.6, the owner's call): how many expenses
              is not what the page is opened for, and its room is what the
              two amounts needed. */}
          <FigureTile label="Spent" value={currency(total)} note={vatLabel} />
          {recurring.series > 0 && (
            <FigureTile
              label="Monthly"
              value={currency(view === "net" ? recurring.netTotal : recurring.total)}
              note="repeats"
            />
          )}
        </div>

        {/*
          The phone's toolbar: which period, then which categories, as the
          same chips the Orders page puts on its surface — and the period
          picker is where the folded-away rail went. Search is not here at
          all; it is up in the header (see `PageSearch`). **Pinned under
          the header while the list scrolls**, like Orders' (`--header-h`).
        */}
        <div className="sticky top-[var(--header-h,72px)] z-20 -mx-4 mt-2 bg-cream/95 backdrop-blur md:hidden">
          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-4 py-2 [&>*]:shrink-0">
            <SelectDropdown
              label="Period"
              icon={<CalendarDays size={13} />}
              wordOnPhone={false}
              options={periods.map((p) => ({ id: p.key, label: p.label }))}
              value={selectedKey}
              onChange={setSelectedKey}
            />
            <FilterDropdown
              label="Category"
              icon={<Tags size={13} />}
              wordOnPhone={false}
              options={categories
                .filter((category) => countByCategory.has(category.name))
                .map((category) => ({
                  value: category.name,
                  label: category.name,
                  count: countByCategory.get(category.name) ?? 0,
                }))}
              selected={categoryFilter}
              onChange={setCategoryFilter}
            />
          </div>
        </div>

        {/*
          The laptop's header (v0.104.2): the period large, then each figure
          as a number over its caption rather than a line of prose, which
          spent the row's width on the words. The section is a container,
          so the header answers its own width rather than the window's —
          both flanks open on a 13" laptop leave the list ~650px. Narrower
          than that the search folds to a button and Add drops its second word, and
          past even that the controls wrap under the figures, right-aligned,
          rather than overflowing the card.
        */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 max-md:hidden">
          <div className="flex items-center gap-4">
            <h2 className="font-display text-2xl leading-none font-extrabold whitespace-nowrap text-ink">{period?.label}</h2>
            {/* Which convention these figures are in, under them rather
                than in a settings pane — the switch is in the nav and its
                effect is here. */}
            <HeaderFigure value={currency(total)} caption={vatLabel} />
            <RecurringNote recurring={recurring} />
          </div>
          <div className="ml-auto flex items-center gap-2">
            <PageSearch
              value={query}
              onChange={setQuery}
              placeholder="Search expenses"
              label="Search expenses by business, description or category"
              className="w-44"
              collapsible
              onOpenChange={setSearchOpen}
            />
            {/* Where the search had to fold, opening it takes the filter's
                place: the two would not fit side by side there. */}
            <span className={searchOpen || needle ? "contents @max-[50rem]:hidden" : "contents"}>
            <FilterDropdown
              label="Category"
              options={categories
                .filter((category) => countByCategory.has(category.name))
                .map((category) => ({
                  value: category.name,
                  label: category.name,
                  count: countByCategory.get(category.name) ?? 0,
                }))}
              selected={categoryFilter}
              onChange={setCategoryFilter}
            />
            </span>
            <button
              onClick={() => setAdding(true)}
              aria-label="Add expense"
              className="press flex items-center gap-1.5 rounded-full bg-black px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-cream"
            >
              <Plus size={15} />
              Add<span className="@max-[52rem]:hidden"> expense</span>
            </button>
          </div>
        </div>

        {(adding || editing) && (
          <ExpenseFormModal
            expense={editing ?? undefined}
            categories={categories}
            paymentMethods={paymentMethods}
            staff={staff}
            vatRate={vatRate}
            onClose={() => {
              setAdding(false);
              setEditingKey(null);
            }}
            onDelete={
              editing
                ? () => {
                    // Close first: the undo bar is portalled and fixed, so
                    // it would otherwise come up behind the dialog that
                    // raised it.
                    setEditingKey(null);
                    deleteEntry(editing.key);
                  }
                : undefined
            }
            onSaved={(date) => {
              setAdding(false);
              setEditingKey(null);
              if (!editing) setSelectedKey(date.slice(0, 7));
              refresh();
            }}
          />
        )}

        {mobile ? (
          <div className="mt-3">
            {entries.length === 0 ? (
              emptyState
            ) : (
              <ExpensesMobileList entries={entries} amountOf={forExpense} onOpen={setEditingKey} />
            )}
          </div>
        ) : (
        <div className="mt-4 flex flex-col gap-1.5">
          {entries.map((entry, at) => (
            <ExpenseRow
              key={entry.key}
              index={at}
              entry={entry}
              value={forExpense(entry)}
              categories={categories}
              paymentMethods={paymentMethods}
              staff={staff}
              onOpen={() => setEditingKey(entry.key)}
              onPatch={(change) => patch(entry, change)}
              onDelete={() => deleteEntry(entry.key)}
            />
          ))}
          {entries.length === 0 && emptyState}
        </div>
        )}

        {/*
          Add expense, as the one thing you might arrive at this page
          wanting to do — "standing in a shop with a receipt" is half the
          reason the phone layout exists. Above the bottom bar and clear of
          the home indicator, the same button the Orders page carries.
        */}
        <button
          onClick={() => setAdding(true)}
          aria-label="Add expense"
          className="press fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 flex h-14 w-14 items-center justify-center rounded-full bg-black text-cream shadow-xl md:hidden"
        >
          <Plus size={22} />
        </button>
      </section>

      {!mobile && chartsAuto && (
        <div className="flex min-[1360px]:hidden">
          <PaneRail label="Charts" side="right" onExpand={() => setPane("charts", false)} />
        </div>
      )}
      {!mobile &&
        (chartsFolded ? (
          <PaneRail label="Charts" side="right" onExpand={() => setPane("charts", false)} />
        ) : (
        <div className={`flex min-w-0 flex-col gap-6 ${chartsAuto ? "max-[1359px]:hidden" : ""}`}>
          <section className="min-w-0 rounded-card border border-line bg-card p-6">
            {/* The fold sits on the first card's heading because it is the
                top of the column — one control for all three, where the eye
                already is when it reaches them. */}
            <div className="flex items-center justify-between gap-1">
              <h2 className="font-display text-base font-bold text-ink">Category breakdown</h2>
              <FoldButton side="right" title="Fold the charts away" onClick={() => setPane("charts", true)} />
            </div>
            <div className="mt-4">
              <BarBreakdown slices={slices} />
            </div>
          </section>

          {/*
            Where the money went, biggest first. The breakdown answers "which
            category", this answers "which expense" — the one that is usually
            behind a month looking heavier than it should.
          */}
          <section className="min-w-0 rounded-card border border-line bg-card p-6">
            <h2 className="font-display text-base font-bold text-ink">Biggest expenses</h2>
            <ul className="mt-3 flex flex-col">
              {biggest.map((entry) => (
                <li key={entry.key}>
                  <button
                    onClick={() => setEditingKey(entry.key)}
                    className="hover-line flex w-full items-baseline gap-2 rounded-lg px-2 py-1.5 text-left"
                  >
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
                      {entry.business || entry.note || entry.categoryName}
                    </span>
                    <span className="shrink-0 text-xs font-bold text-ink tabular-nums">
                      {currency(forExpense(entry))}
                    </span>
                  </button>
                </li>
              ))}
              {biggest.length === 0 && <p className="text-sm text-ink-soft">Nothing in this period.</p>}
            </ul>
          </section>

          {/*
            Cumulative, not per-day: the question a period asks is "how fast
            is this adding up", and a bar per day answers a different one —
            most days are empty, and the ones that aren't say nothing about
            where the total is heading.
          */}
          <section className="min-w-0 rounded-card border border-line bg-card p-6">
            <h2 className="font-display text-base font-bold text-ink">Spend so far</h2>
            <p className="mt-0.5 mb-3 text-xs text-ink-soft">Adding up across the period.</p>
            {cumulative.values.length > 1 ? (
              <LineChart
                series={[{ label: "Spent", color: CHART_COLORS.ochre, values: cumulative.values }]}
                xLabels={cumulative.labels}
                height={150}
              />
            ) : (
              <p className="text-sm text-ink-soft">Not enough dated expenses to plot yet.</p>
            )}
          </section>
        </div>
        ))}
    </div>
  );
}

/**
 * One expense, as columns rather than a run of text.
 *
 * The order is what the eye needs in the order it needs it: **when**, in
 * what **category**, **which business** — the line's subject, set darker
 * than anything around it — and then **what it bought**, quieter beside
 * it. Those last two were one field until an expense could name its
 * supplier, which made a single string answer two questions and left the
 * shop buried mid-sentence. Who paid and how ride right, just before the
 * amount, because they qualify the expense rather than identify it; both
 * are chips with an icon, so they read as attributes at a glance instead
 * of two more strings.
 *
 * The date drops its year. Everything here is one season, and the year
 * repeated on every row is four characters of noise per line.
 *
 * Clicking the row opens it for editing; the fields that get corrected
 * most — the description and the amount — are also editable in place, so
 * a typo doesn't need a popup.
 */
function ExpenseRow({
  index,
  entry,
  value,
  categories,
  paymentMethods,
  staff,
  onOpen,
  onPatch,
  onDelete,
}: {
  /** Its place in the arrival cascade — see `.motion-row`. */
  index: number;
  entry: Expense;
  /** The amount in the current VAT convention — see ExpensesClient. */
  value: number;
  categories: ExpenseCategory[];
  paymentMethods: PaymentMethod[];
  staff: StaffAccount[];
  onOpen: () => void;
  onPatch: (change: Record<string, unknown>) => Promise<void>;
  onDelete: () => void;
}) {
  return (
    <div
      onClick={(event) => {
        // Only a click on the row itself opens it — the inline editors and
        // the trash are interactive elements of their own, and swallowing
        // their clicks here would make editing a field open a popup over it.
        if ((event.target as HTMLElement).closest("button, input, select, a")) return;
        onOpen();
      }}
      // The whole row is what opens an expense (v0.104.2 dropped the
      // separate open button), so it takes focus and opens on Enter or
      // Space too — only when the row itself has focus, as on Orders.
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        onOpen();
      }}
      style={{ "--i": Math.min(index, 12) } as React.CSSProperties}
      className="motion-row hover-line group grid min-w-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent/50 grid-cols-[5.25rem_9rem_minmax(0,1fr)_minmax(0,1.6fr)_auto_auto] items-center gap-x-2 rounded-xl border border-line bg-card/70 px-3 py-2 text-sm"
    >
      {/*
        Date, description and amount are the row: when, what for, what it
        cost. Everything else qualifies those three and is set quieter.

        No year — the period says which one, and repeating it on every row
        is noise down the column.
      */}
      <DateCell date={entry.date} onChange={(date) => onPatch({ date })} />

      {/* A chip, because a category is a class the row belongs to rather
          than a value it holds — the same reasoning the order type chip
          follows on the Orders table. */}
      <span className="min-w-0">
        <EditableCell
          chip
          displayValue={<CategoryChip name={entry.categoryName} />}
          editValue={String(entry.categoryId)}
          options={categories.map((category) => ({ value: String(category.id), label: category.name }))}
          onSave={(raw) => onPatch({ categoryId: Number(raw) })}
        />
      </span>

      {/* Who took the money — the subject of the line, and what the eye
          lands on when scanning for a supplier. */}
      <span className="min-w-0">
        <EditableCell
          displayValue={
            <span className="block truncate font-semibold text-ink">
              {entry.business || <span className="font-normal text-ink-soft">Add a business</span>}
            </span>
          }
          editValue={entry.business}
          onSave={(raw) => onPatch({ business: raw })}
        />
      </span>

      {/* What it bought, and only that. It used to carry the supplier too,
          which made one field answer two questions and left neither
          readable down a column. */}
      <span className="min-w-0">
        <EditableCell
          displayValue={
            <span className="block truncate text-ink-soft">
              {entry.note || <span className="text-ink-soft">Add a description</span>}
            </span>
          }
          editValue={entry.note}
          onSave={(raw) => onPatch({ note: raw })}
        />
      </span>

      {/* Who and how, right-aligned against the amount: they qualify the
          expense rather than identify it. Both stay on one line — "+ who"
          broke over two in a narrow column and read as two controls. */}
      <span className="flex shrink-0 items-center justify-end gap-1.5">
        {/* That this cost comes back is the same kind of fact as who paid
            it and how — something true *about* the expense rather than
            part of what it is — so it wears the same chip and sits with
            them. Not an `EditableCell`: it is changed by opening the
            expense, because ticking it starts a series that writes rows,
            which is more than a cell should do on a stray click. */}
        {entry.recurring && <AttributeChip icon={<Repeat size={11} />} label="Monthly" />}
        <EditableCell
          chip
          displayValue={
            entry.staffName ? (
              <AttributeChip icon={<UserRound size={11} />} label={entry.staffName} />
            ) : (
              <AddChip label="who" />
            )
          }
          editValue={String(entry.staffId ?? "")}
          // No blank option here: `EditableCell` already offers one, and
          // two dashes in a row of four choices reads as a bug.
          options={staff.map((person) => ({ value: String(person.id), label: person.name }))}
          onSave={(raw) => onPatch({ staffId: raw ? Number(raw) : null })}
        />
        <EditableCell
          chip
          displayValue={
            entry.paymentMethodName ? (
              <AttributeChip icon={<CreditCard size={11} />} label={entry.paymentMethodName} />
            ) : (
              <AddChip label="how" />
            )
          }
          editValue={String(entry.paymentMethodId ?? "")}
          options={paymentMethods.map((method) => ({ value: String(method.id), label: method.name }))}
          onSave={(raw) => onPatch({ paymentMethodId: raw ? Number(raw) : null })}
        />
      </span>

      <span className="flex shrink-0 items-center gap-1">
        <span className="w-[6.5rem] text-right text-[15px] font-bold text-ink tabular-nums">
          <EditableCell
            displayValue={<span className="block text-right">{currency(value)}</span>}
            editValue={String(entry.amount)}
            type="number"
            onSave={(raw) => onPatch({ amount: Number(raw) })}
          />
        </span>
        <button
          onClick={onDelete}
          title="Delete this expense"
          aria-label="Delete this expense"
          className="reveals-on-hover opacity-0 rounded-full p-1.5 text-ink-soft transition group-hover:opacity-100 focus-visible:opacity-100 hover:bg-ink/10 hover:text-ink"
        >
          <Trash2 size={13} />
        </button>
      </span>
    </div>
  );
}

/**
 * The date, with the control that changes it.
 *
 * The circle appears on hover and opens the browser's own date picker —
 * a date is picked from a calendar, not typed, and a bare text cell that
 * happened to accept a date was neither. The input sits under the button
 * rather than beside it: `showPicker()` needs a real date input, and one
 * that is only a target would take space on every row for nothing.
 */
function DateCell({ date, onChange }: { date: string; onChange: (date: string) => void }) {
  const input = useRef<HTMLInputElement>(null);

  return (
    <span className="flex shrink-0 items-center gap-0.5">
      <span className="font-semibold text-ink tabular-nums">{formatOrderDate(date)}</span>
      <span className="relative">
        <button
          onClick={() => input.current?.showPicker()}
          title="Change the date"
          aria-label="Change the date"
          className="reveals-on-hover opacity-0 rounded-full p-1 text-ink-soft transition group-hover:opacity-100 focus-visible:opacity-100 hover:bg-ink/10 hover:text-ink"
        >
          <CalendarDays size={13} />
        </button>
        <input
          ref={input}
          type="date"
          value={date}
          onChange={(event) => event.target.value && onChange(event.target.value)}
          // Present for the picker to anchor to, and no larger than the
          // button it hides behind.
          className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
          tabIndex={-1}
          aria-hidden
        />
      </span>
    </span>
  );
}

function CategoryChip({ name }: { name: string }) {
  return (
    <span className="chip-neutral inline-flex max-w-full items-center gap-1.5 truncate rounded-full bg-black/5 px-2 py-0.5 text-xs font-medium text-ink-soft">
      <span className="shrink-0">{expenseCategoryIconElement(name)}</span>
      <span className="truncate">{name}</span>
    </span>
  );
}

/**
 * What repeats every month, beside the period's own total.
 *
 * The figure this feature was asked for: "a sense of the predictable
 * expense for next month". It is deliberately *not* part of the total — a
 * period's total is what that period cost, and folding a forecast into it
 * would make a figure that reconciles against nothing.
 *
 * Summed per series from its newest row, so a rent rise counts once and at
 * the new number. Drawn only where something actually repeats: a "₪0
 * repeats monthly" on a ledger with no recurring costs is a line that
 * teaches nobody anything.
 */
function RecurringNote({ recurring }: { recurring: RecurringSummary }) {
  const { view } = useVatView();
  if (recurring.series === 0) return null;
  const amount = view === "net" ? recurring.netTotal : recurring.total;
  return (
    <HeaderFigure
      value={currency(amount)}
      caption={
        <>
          <Repeat size={11} aria-hidden /> repeats monthly
        </>
      }
      title={`${recurring.series} ${recurring.series === 1 ? "cost repeats" : "costs repeat"} every month`}
    />
  );
}

/** A figure in the Expenses header: the number, and under it what it is. */
function HeaderFigure({ value, caption, title }: { value: string; caption: React.ReactNode; title?: string }) {
  return (
    <span title={title} className="flex shrink-0 flex-col">
      <span className="text-lg leading-tight font-bold whitespace-nowrap text-ink tabular-nums">{value}</span>
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap text-ink-soft">{caption}</span>
    </span>
  );
}

function AttributeChip({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <span className="chip-neutral inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-black/5 px-1.5 py-0.5 text-[10px] font-semibold text-ink-soft">
      {icon}
      {label}
    </span>
  );
}

/**
 * The empty half of an attribute — a button rather than a hint, because
 * that is what it is. One line always: "+ who" wrapped onto two in a
 * narrow column and read as two separate controls.
 */
function AddChip({ label }: { label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full border border-dashed border-current px-1.5 py-0.5 text-[10px] font-semibold text-ink-soft">
      + {label}
    </span>
  );
}
