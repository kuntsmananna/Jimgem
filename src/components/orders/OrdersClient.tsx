"use client";

import { dateOfIso, useTodayIso } from "@/components/useToday";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, CalendarRange, ChefHat, Columns3, Copy, CreditCard, ListChecks, Plus, Table2, Trash2, Wallet, X, type LucideIcon } from "lucide-react";
import {
  PAYMENT_STATUS_LABEL,
  isBooked,
  stillDue,
  stageMap,
  unitsPerPackageMap,
  type Order,
  type PaymentStatus,
  type Rates,
  type ProductionStatus,
} from "@/lib/orderTypes";
import type { ContentPreset, Flavor, PackageType, PaymentMethod } from "@/lib/settings";
import type { Client } from "@/lib/clients";
import { SCOPES, inRange, previousRange, scopeRange, totalOf, type ScopeId } from "@/lib/orderScope";
import { useStages } from "@/components/ProductionStagesContext";
import { useVatView } from "@/components/VatViewContext";
import { OrdersSummary } from "./OrdersSummary";
import { PaneRail } from "@/components/PaneFold";
import { ORDERS_FIGURES_COOKIE, serializeFiguresFolded } from "@/lib/paneFolds";
import { writePrefCookie } from "@/lib/prefCookie";
import { COLUMNS, FIXED_COLUMNS, MONEY_COLUMNS, OrdersTable } from "./OrdersTable";
import { PaymentMethodsProvider } from "./PaymentMethodsContext";
import { FoodCostProvider } from "./FoodCostContext";
import { DueSoonStrip } from "./DueSoonStrip";
import { dueSoon } from "@/lib/dueSoon";
import { EmptyState } from "@/components/EmptyState";
import { useCanSeeMoney, useIsAdmin } from "@/components/RoleContext";
import { ColumnsMenu } from "./ColumnsMenu";
import { useHiddenColumns } from "./useColumnWidths";
import { OrdersKanban } from "./OrdersKanban";
import { OrdersCalendar, type CalendarMode } from "./OrdersCalendar";
import { OrderFormModal } from "./OrderFormModal";
import { FilterDropdown, SelectDropdown, type FilterOption } from "./Dropdown";
import { PageSearch, matchesSearch } from "@/components/SearchInput";
import { useIsMobile } from "@/components/useMediaQuery";
import { FigureTile } from "@/components/FigureTile";
import { OrdersMobileList } from "./OrdersMobileList";
import { UndoToast, useUndoToast } from "@/components/UndoToast";
import { ClientModal } from "@/components/clients/ClientModal";
import { looksLikeSameClient } from "@/lib/clientName";
import { sendWrite } from "@/components/saveError";
import { notify } from "@/components/Notices";

type View = "table" | "kanban" | "calendar";

const VIEWS: { id: View; label: string; Icon: LucideIcon }[] = [
  { id: "table", label: "Table", Icon: Table2 },
  { id: "kanban", label: "Kanban", Icon: Columns3 },
  { id: "calendar", label: "Calendar", Icon: CalendarDays },
];

/**
 * The phone's two card shapes. Not a fourth `View`: the board and the
 * calendar are not offered below the breakpoint at all, so this is a
 * choice *within* the list rather than a peer of them, and folding it into
 * `View` would have put two dead options on the desktop switcher.
 */
const CALENDAR_MODES: { id: CalendarMode; label: string }[] = [
  { id: "month", label: "Monthly" },
  { id: "week", label: "Weekly" },
];

/**
 * The toolbar's segmented pills — time scope, calendar mode, view — which
 * were three copies of the same markup differing only in which state they
 * read. An `icon` is optional because only the view switcher carries one.
 */
function PillGroup<T extends string>({
  items,
  value,
  onChange,
}: {
  items: readonly { id: T; label: string; Icon?: LucideIcon }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex w-fit items-center gap-1 rounded-full bg-card p-1">
      {items.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap transition ${
            value === id ? "bg-black text-cream" : "text-ink-soft hover:text-ink"
          }`}
        >
          {Icon && <Icon size={14} />}
          {label}
        </button>
      ))}
    </div>
  );
}

/** Dropdown options with a live count of how many orders carry each value. */
function optionsWithCounts<T extends string>(labels: Record<T, string>, values: T[]): FilterOption<T>[] {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return (Object.keys(labels) as T[]).map((value) => ({
    value,
    label: labels[value],
    count: counts.get(value) ?? 0,
  }));
}

/** The Paid by filter's value for an order with no payment method yet. */
const NO_METHOD = "none";

export function OrdersClient({
  orders,
  flavors,
  packageTypes,
  presets,
  clients,
  rates,
  paymentMethods,
  unitCosts,
  figuresFolded: initiallyFolded,
}: {
  orders: Order[];
  flavors: Flavor[];
  packageTypes: PackageType[];
  presets: ContentPreset[];
  /** Everyone on file, for the order form's customer picker. */
  clients: Client[];
  rates: Rates;
  /** Archived included, so an order paid by a retired method still names it. */
  paymentMethods: PaymentMethod[];
  /** What a unit of each flavour costs to make — empty for a staff login. */
  unitCosts: Record<string, number>;
  /** The figures pane was folded when the page loaded — read from its cookie. */
  figuresFolded: boolean;
}) {
  const router = useRouter();
  const [figuresFolded, setFiguresFolded] = useState(initiallyFolded);
  // Written straight to the cookie, never refreshed: nothing on the server
  // depends on it beyond getting the first paint right.
  const toggleFigures = () => {
    const next = !figuresFolded;
    setFiguresFolded(next);
    writePrefCookie(ORDERS_FIGURES_COOKIE, serializeFiguresFolded(next));
  };
  const searchParams = useSearchParams();
  const stages = useStages();
  const [view, setView] = useState<View>("table");
  const [paymentFilter, setPaymentFilter] = useState<Set<PaymentStatus>>(new Set());
  // Payment-method ids as strings, plus NO_METHOD for "nobody has said yet".
  const [methodFilter, setMethodFilter] = useState<Set<string>>(new Set());
  // The next fortnight by default: the page is a work queue first and an
  // archive second, and 74 orders spanning a year buries the ones due.
  const [scope, setScope] = useState<ScopeId>("14d");
  // The calendar navigates by its own month, so on that view the left slot
  // shows how to read the grid instead of which orders are in play.
  const [calendarMode, setCalendarMode] = useState<CalendarMode>("month");
  /**
   * Which stages are in play — all of them by default (v0.90.5, the owner's
   * call): a finished, paid order is still one worth seeing on the list,
   * and the 14-day scope already keeps the page a work queue. Empty is
   * "all", as for the payment filters. A finished order is told apart by
   * its fill on a phone (`OrdersMobileList`).
   */
  const [stageFilter, setStageFilter] = useState<Set<ProductionStatus>>(new Set());
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  // The Dashboard's Latest orders list links here with ?order=<key> to
  // open that order's pane directly. Read once on mount: arriving from
  // that link is a navigation, so the component mounts fresh.
  const [openKey, setOpenKey] = useState<string | null>(() => searchParams.get("order"));
  const [query, setQuery] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);
  /**
   * The client whose card is open over the table.
   *
   * Opened here rather than by navigating to /clients: the question a
   * customer name raises is "who is this?", asked while working the orders
   * list — and answering it by throwing the page away, with its scope, its
   * search and its scroll position, is a poor trade for one lookup.
   */
  const [openClientId, setOpenClientId] = useState<number | null>(null);
  /*
    Which of the table's columns are on screen. Held here rather than in
    `OrdersTable` because the control that changes them lives in this
    toolbar — the table is inside a scrolling card with a sticky header and
    has nowhere to put a button that isn't sitting over a column.

    The select column is not offered: it is the selection control rather
    than data, and keeping it always on means the table can never render
    with nothing in it at all.
  */
  /*
   * A staff account sees no money, so Amount, Deposit and Payment are not
   * in the menu and not in the table. Folded into the same hidden set the
   * menu writes, rather than given the table a second mechanism: one way
   * for a column to be absent means the header, the `<colgroup>` and every
   * row's cell cannot disagree about which columns there are, which is
   * exactly the invariant a `<col>` matching by position depends on.
   */
  const money = useCanSeeMoney();
  /*
   * Booking an order and deleting one are an admin's.
   *
   * Booking because it has to be priced, and a form with no money side
   * would quote every new order at nothing; deleting because it goes
   * through the batch route, which refuses a staff account outright. Both
   * routes say so on the server too — this only stops the page offering a
   * button that leads to a 403.
   */
  const admin = useIsAdmin();
  const hideable = useMemo(
    () =>
      COLUMNS.filter(
        (column) =>
          !FIXED_COLUMNS.includes(column.id) &&
          (money || !MONEY_COLUMNS.includes(column.id as (typeof MONEY_COLUMNS)[number])),
      ),
    [money],
  );
  const hideableIds = useMemo(() => hideable.map((column) => column.id), [hideable]);
  const { hidden, toggle: toggleColumn, showAll: showAllColumns } = useHiddenColumns(hideableIds);
  const hiddenColumns = useMemo(
    () => (money ? hidden : new Set<string>([...hidden, ...MONEY_COLUMNS])),
    [money, hidden],
  );
  const undoToast = useUndoToast();
  const [batchNote, setBatchNote] = useState<string | null>(null);

  /**
   * Free text, applied before every other filter and therefore to every
   * view — the board and the calendar included. A search that only
   * narrowed the table would be a different page's control.
   *
   * It reads the fields an order is actually remembered by: who it is
   * for, what kind of event, where it is going, and the note. Not the
   * money or the dates, which have columns and a scope of their own.
   */
  const needle = query.trim();
  /*
   * A search looks through **every order**, whatever the window and the
   * filters say (v0.87, the owner's pick). Somebody typing a name is asking
   * "where is Maya's order", and the answer was being hidden by a 14-day
   * window and a status filter they had not touched — two dead ends before
   * a delivered order from March appeared. The filters are paused, not
   * cleared: empty the box and the list is narrowed exactly as before.
   */
  const searching = needle !== "";
  // The client's phone too, as the Clients page's search already does: a
  // number is often all somebody has when they ring about an order.
  const phoneOf = useMemo(() => new Map(clients.map((client) => [client.id, client.phone])), [clients]);
  const bySearch = useMemo(
    () =>
      orders.filter((o) =>
        matchesSearch(query, [
          o.customer,
          o.customerType,
          o.location,
          o.notes,
          o.clientId === null ? "" : (phoneOf.get(o.clientId) ?? ""),
        ]),
      ),
    [orders, query, phoneOf],
  );

  const byPayment = useMemo(
    () => bySearch.filter((o) => searching || paymentFilter.size === 0 || paymentFilter.has(o.paymentStatus)),
    [bySearch, paymentFilter, searching],
  );

  const byMethod = useMemo(
    () =>
      byPayment.filter(
        (o) =>
          searching ||
          methodFilter.size === 0 ||
          methodFilter.has(o.paymentMethodId === null ? NO_METHOD : String(o.paymentMethodId)),
      ),
    [byPayment, methodFilter, searching],
  );

  /**
   * Table and calendar narrow to the chosen stages. Kanban does not use
   * this: it *is* the production board, its columns already are the
   * stages, and hiding one would leave the board unable to show work it
   * is meant to be tracking.
   */
  const filtered = useMemo(
    () => byMethod.filter((o) => searching || stageFilter.size === 0 || stageFilter.has(o.productionStatus)),
    [byMethod, stageFilter, searching],
  );

  /*
    Read once per render rather than per call, so every scope boundary and
    every total on this pass is measured from the same instant.
  */
  const todayDay = useTodayIso();
  const today = dateOfIso(todayDay);
  const range = scopeRange(scope, today);
  const previous = previousRange(scope, today);
  const scopeLabel = SCOPES.find((s) => s.id === scope)?.label ?? "";

  /**
   * What this view is working from, before the scope narrows it. Kanban
   * keeps its Delivered column, which is the only difference between the
   * two lists — so the choice is made once here rather than at each of
   * the four places that used to repeat the ternary.
   */
  const source = view === "kanban" ? byMethod : filtered;
  const inScope = searching ? source : source.filter((o) => inRange(o.date, range));
  /*
   * What a bulk action acts on: the ticked rows still on screen in the
   * table (v0.107). A row ticked and then filtered out of view, or left
   * ticked while on the board, stayed in the set and was deleted or
   * re-statused with the rest, unseen.
   */
  const visibleKeys = new Set(view === "table" ? inScope.map((o) => o.key) : []);
  const picked = new Set([...selectedKeys].filter((key) => visibleKeys.has(key)));

  // The summary describes exactly the list on screen, against the same
  // list one window back, in whichever VAT convention the nav is set to.
  const { forOrder } = useVatView();
  const unitsPerPackage = useMemo(() => unitsPerPackageMap(packageTypes), [packageTypes]);
  // Stable while its inputs are, so the rail's context does not change
  // identity on every keystroke elsewhere on the page.
  const foodCosts = useMemo(() => ({ unitCosts, unitsPerPackage }), [unitCosts, unitsPerPackage]);
  /*
   * A phone gets a different tree, not a different stylesheet: the table
   * is fifteen columns of `EditableCell` and hiding it in CSS would still
   * build all of it. The desktop half also carries `max-md:hidden`, so
   * during the frame before this hook has an answer the page shows
   * nothing rather than a 1100px table.
   */
  const mobile = useIsMobile();

  const stageIndex = useMemo(() => stageMap(stages), [stages]);
  // Booked events this week still owing — every order, not just the ones
  // in scope: a reminder that hid behind the filters would not remind.
  // Not redone per keystroke: it reads every order.
  const soon = useMemo(
    () => (money ? dueSoon(orders, stageIndex, dateOfIso(todayDay)) : []),
    [money, orders, stageIndex, todayDay],
  );
  const totals = totalOf(inScope, unitsPerPackage, stageIndex, forOrder);
  const previousTotals = totalOf(
    previous === null || searching ? [] : source.filter((o) => inRange(o.date, previous)),
    unitsPerPackage,
    stageIndex,
    forOrder,
  );

  /*
   * What the list says when it is empty — one component for the table and
   * the phone's cards, worded by *why* it is empty so the button under it
   * turns the right knob. A search that finds nothing is its own answer:
   * pointing at the time scope would send you widening a window that was
   * never the reason.
   */
  const emptyButton = "press rounded-xl px-4 py-2 text-sm font-semibold";
  const addButton = admin && (
    <button onClick={() => setAdding(true)} className={`${emptyButton} bg-black text-cream`}>
      + New order
    </button>
  );
  const emptyState =
    needle && bySearch.length === 0 ? (
      <EmptyState
        title={`Nothing matches “${needle}”`}
        hint="Search looks through every order — the customer, the type of event, the location and the notes."
        actions={
          <button onClick={() => setQuery("")} className={`${emptyButton} bg-card text-ink shadow-[inset_0_0_0_1px_var(--color-line)]`}>
            Clear search
          </button>
        }
      />
    ) : orders.length === 0 ? (
      <EmptyState title="No orders yet" hint="The first booking you take will show up here." actions={addButton} />
    ) : filtered.length > 0 ? (
      <EmptyState
        title={`No orders in ${scopeLabel.toLowerCase()}`}
        hint="A quiet stretch. Widen the window to see what’s further out, or take a new booking."
        actions={
          <>
            <button onClick={() => setScope("all")} className={`${emptyButton} bg-card text-ink shadow-[inset_0_0_0_1px_var(--color-line)]`}>
              Show all time
            </button>
            {addButton}
          </>
        }
      />
    ) : (
      <EmptyState
        title="No orders match these filters"
        hint="Every order is filtered out by the payment, paid-by or status choices above."
        actions={
          <button
            onClick={() => {
              setPaymentFilter(new Set());
              setMethodFilter(new Set());
              setStageFilter(new Set());
            }}
            className={`${emptyButton} bg-card text-ink shadow-[inset_0_0_0_1px_var(--color-line)]`}
          >
            Clear filters
          </button>
        }
      />
    );

  const openOrder = openKey ? (orders.find((o) => o.key === openKey) ?? null) : null;
  const openClient = openClientId === null ? null : (clients.find((c) => c.id === openClientId) ?? null);

  /*
   * What the open client's card shows.
   *
   * Derived plainly, not through `useMemo`. It is a filter over the orders
   * already on screen and runs only while a card is open, which is cheaper
   * than the memo would have been anyway — and `eslint-plugin-react-hooks`
   * rejected the memo outright: depending on the per-render `stageIndex`
   * map is memoisation it cannot prove safe, and one such memo makes it
   * give up on the whole component.
   */
  const clientCard = openClient && {
    lines: orders
      .filter((order) => order.clientId === openClient.id)
      .map((order) => {
        const booked = isBooked(order, stageIndex);
        return {
          key: order.key,
          date: order.date,
          customer: order.customer,
          customerType: order.customerType,
          balance: booked ? stillDue(order) : 0,
        };
      }),
    similar: clients.filter(
      (other) => other.id !== openClient.id && looksLikeSameClient(other.name, openClient.name),
    ),
  };

  const paymentOptions = useMemo(
    () =>
      optionsWithCounts(
        PAYMENT_STATUS_LABEL,
        orders.map((o) => o.paymentStatus),
      ),
    [orders],
  );

  /**
   * The owner's payment methods with how many orders each holds, then "Not
   * yet" for orders nobody has given one. Live methods are offered; a
   * retired one only while orders still name it, so those can be found
   * rather than filtered into nowhere — the rule `stageOptions` follows.
   */
  const methodOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const order of orders) {
      const key = order.paymentMethodId === null ? NO_METHOD : String(order.paymentMethodId);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [
      ...paymentMethods
        .filter((m) => !m.archivedAt || (counts.get(String(m.id)) ?? 0) > 0)
        .map((m) => ({ value: String(m.id), label: m.name, count: counts.get(String(m.id)) ?? 0 })),
      { value: NO_METHOD, label: "Not yet", count: counts.get(NO_METHOD) ?? 0 },
    ];
  }, [orders, paymentMethods]);

  const stageOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const order of orders) {
      counts.set(order.productionStatus, (counts.get(order.productionStatus) ?? 0) + 1);
    }
    // Only live stages are offered, but one still holding orders stays on
    // the list so those rows can be found rather than filtered into
    // nowhere.
    return stages
      .filter((stage) => !stage.archivedAt || (counts.get(stage.key) ?? 0) > 0)
      .map((stage) => ({ value: stage.key, label: stage.label, count: counts.get(stage.key) ?? 0 }));
  }, [orders, stages]);

  function refresh() {
    router.refresh();
  }

  /** Also drops ?order= so refreshing doesn't reopen a pane you closed. */
  function closePane() {
    setOpenKey(null);
    if (searchParams.get("order")) router.replace("/orders");
  }

  function toggleSelect(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  /** Over what the table actually shows, so the scope can't select rows off screen. */
  function toggleAll() {
    setSelectedKeys((prev) =>
      prev.size === inScope.length ? new Set() : new Set(inScope.map((o) => o.key)),
    );
  }

  async function runBatch(body: Record<string, unknown>, verb: string): Promise<boolean> {
    setBatchBusy(true);
    setBatchNote(null);
    const { response, error } = await sendWrite("change", "/api/orders/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...body,
        ids: Array.from(picked).map(Number),
      }),
    });
    setBatchBusy(false);
    // Refused or never arrived: say so, and keep the selection so the
    // same action can simply be tried again.
    if (error || !response) {
      setBatchNote(error);
      return false;
    }
    const result = (await response.json().catch(() => ({ succeeded: 0, failed: 0 }))) as {
      succeeded: number;
      failed: number;
    };
    // Report partial success rather than silently dropping the failures.
    setBatchNote(
      result.failed > 0
        ? `${result.succeeded} ${verb}, ${result.failed} couldn't be.`
        : `${result.succeeded} ${verb}.`,
    );
    setSelectedKeys(new Set());
    refresh();
    return true;
  }

  /**
   * Deletes, and offers the way back.
   *
   * No confirmation in front of it any more: an order is put aside rather
   * than destroyed (migration 024), so the honest control is an Undo
   * afterwards rather than a dialog asking everyone to prove they meant it
   * every time — which is the one that gets clicked through unread.
   *
   * The ids are captured before the batch clears the selection, because
   * they are what Undo has to restore.
   */
  async function batchDelete() {
    const ids = Array.from(picked).map(Number);
    const count = ids.length;
    // No Undo offered for a delete that did not happen.
    if (!(await runBatch({ action: "delete" }, "deleted"))) return;
    undoToast.show(`${count} ${count === 1 ? "order" : "orders"} deleted`, async () => {
      await restoreOrders(ids);
      setBatchNote(null);
    });
  }

  /**
   * Deletes the one order a popup has open, for the phone.
   *
   * On a laptop an order is deleted from the table's bulk bar, which is
   * reached through a checkbox revealed on hover — an affordance a phone
   * cannot perform, and the card deliberately carries no controls of its
   * own. So the delete lives in the form, exactly as it does for an
   * expense, and goes through the same batch route with one id rather
   * than growing a second delete path.
   *
   * The popup is closed **before** the row goes, or the undo bar — which
   * is portalled and fixed — would come up behind the dialog that raised
   * it, and the form would be sitting on an order that no longer exists.
   */
  async function deleteOne(order: Order) {
    const id = Number(order.key);
    closePane();
    const { error } = await sendWrite("order", "/api/orders/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", ids: [id] }),
    });
    refresh();
    if (error) {
      notify(error);
      return;
    }
    undoToast.show("Order deleted", () => restoreOrders([id]));
  }

  /** Undo for a delete — said out loud if it does not go through. */
  async function restoreOrders(ids: number[]) {
    const { error } = await sendWrite("order", "/api/orders/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "restore", ids }),
    });
    if (error) notify(error);
    refresh();
  }

  return (
    <PaymentMethodsProvider value={paymentMethods}>
      <FoodCostProvider value={foodCosts}>
      <div className="flex flex-col gap-5 max-md:gap-3">
        <UndoToast offer={undoToast.offer} onDismiss={undoToast.dismiss} />

        {/*
          Their card, over the table. The orders it lists come from the ones
          already on this page rather than a second read, and it gets no
          `documents` — the Orders page does not load SUMIT's mirror, and the
          section hides itself rather than reporting nothing synced.
        */}
        {openClient && clientCard && (
          <ClientModal
            client={openClient}
            orders={clientCard.lines}
            similar={clientCard.similar}
            onClose={() => setOpenClientId(null)}
            onSaved={() => {
              setOpenClientId(null);
              refresh();
            }}
          />
        )}
        {batchNote && (
          <p className="text-xs font-semibold text-ink-soft">
            {batchNote}{" "}
            <button onClick={() => setBatchNote(null)} className="text-ink-soft underline">
              dismiss
            </button>
          </p>
        )}

        {adding && (
          <OrderFormModal
            flavors={flavors}
            packageTypes={packageTypes}
            presets={presets}
            clients={clients}
            rates={rates}
            onClose={() => setAdding(false)}
            onSaved={() => {
              setAdding(false);
              refresh();
            }}
          />
        )}

        {/*
          One popup for both adding and editing — the side pane it replaced
          is still in the tree (OrderDetailsPane) but nothing routes to it,
          so editing behaves identically wherever you start from.
        */}
        {openOrder && (
          <OrderFormModal
            order={openOrder}
            flavors={flavors}
            packageTypes={packageTypes}
            presets={presets}
            clients={clients}
            rates={rates}
            onClose={closePane}
            onSaved={() => {
              closePane();
              refresh();
            }}
            onDelete={admin ? () => deleteOne(openOrder) : undefined}
          />
        )}

        {/*
          One toolbar row: filters, view switcher, add. Previously two rows —
          a switcher row plus ten filter pills — which cost a lot of vertical
          space above the table for controls used occasionally.

          It spans the page rather than riding inside the content column. It
          used to sit in the column, which put "Add order" on the table's
          right edge where the rail begins — but the column is not the same
          width in every view (the calendar drops the rail and takes the
          page), so everything in the toolbar shifted as the view changed.
          A control that moves out from under the cursor that just pressed
          it is worse than a button not quite meeting an edge.

          Three columns rather than two flanking `flex-1`s: `1fr auto 1fr`
          with both sides allowed to shrink puts the switcher at the exact
          centre of the page whatever the filters beside it happen to
          contain. As flex children the flanks would not shrink past their
          own contents, so the wider group won and nudged the middle across
          — a little, but visibly, and differently on the calendar.
        */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 max-md:hidden">
          {/* When and what, together on the left: which orders are in play
              at all, then which of those. The calendar has no time scope —
              it navigates itself — so its first slot says how the grid is
              drawn instead.

              All three are the same dropdown, and each wears an icon
              instead of its written name: the value is what changes and
              what gets read, while "Payment:" and "Status:" were fixed
              text costing more width than the values beside them. The
              word survives as the pill's title and its accessible name.
              The scope used to be four pills, which spent most of the
              toolbar on a control changed a few times a day and left
              nothing to centre the view switcher in. */}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {view === "calendar" ? (
              // Two options, both always worth seeing — a toggle says
              // that at a glance where a dropdown hides half of it.
              <PillGroup items={CALENDAR_MODES} value={calendarMode} onChange={setCalendarMode} />
            ) : (
              <SelectDropdown
                label="When"
                icon={<CalendarRange size={13} />}
                options={SCOPES}
                value={scope}
                onChange={setScope}
                // "All time" narrows nothing, so it reads as unset.
                active={scope !== "all"}
              />
            )}
            {/* Whether a customer has paid is money, so the filter goes with
                the column it narrows. */}
            {money && (
              <FilterDropdown
                label="Payment"
                icon={<Wallet size={13} />}
                options={paymentOptions}
                selected={paymentFilter}
                onChange={setPaymentFilter}
              />
            )}
            {/* How they paid is money too — the same rule. */}
            {money && (
              <FilterDropdown
                label="Paid by"
                icon={<CreditCard size={13} />}
                options={methodOptions}
                selected={methodFilter}
                onChange={setMethodFilter}
              />
            )}
            <FilterDropdown
              label="Status"
              icon={<ListChecks size={13} />}
              options={stageOptions}
              selected={stageFilter}
              onChange={setStageFilter}
            />
          </div>

          {/* The middle column, and so the centre of the page: the view
              is what the whole page is, so it sits in the middle rather
              than in a corner — and stays there when the view changes. */}
          <PillGroup items={VIEWS} value={view} onChange={setView} />

          {/* Search sits in the gap between the view switcher and Add
              order, rather than at the head of the filters: it is the
              widest net on the page — it runs before every filter and
              narrows the board and the calendar too — and the left group
              is already three controls that each narrow the one before. */}
          <div className="flex min-w-0 items-center justify-end gap-3">
            {/* Only on the table: the board and the calendar have no columns,
                so the control would be a button that does nothing. */}
            {view === "table" && (
              <ColumnsMenu
                columns={hideable}
                hidden={hidden}
                onToggle={toggleColumn}
                onShowAll={showAllColumns}
              />
            )}
            {/* The kitchen's sum of what is coming up — a page of its own,
                reached from here because the orders are what it adds up. */}
            <Link
              href="/prep"
              className="press flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-ink shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-black/5"
            >
              <ChefHat size={14} aria-hidden />
              Prep sheet
            </Link>
            {/* `PageSearch`, so the same field also appears in the phone
                header — this toolbar is `max-md:hidden`, but a portal is not
                inside what hides it. */}
            <PageSearch
              value={query}
              onChange={setQuery}
              placeholder="Search orders"
              label="Search orders by customer, type, location or note"
              className="w-48"
            />
            {admin && (
              <button
                onClick={() => setAdding(true)}
                className="press flex items-center gap-1.5 rounded-full bg-black px-4 py-2 text-sm font-semibold whitespace-nowrap text-cream"
              >
                <Plus size={15} />
                Add order
              </button>
            )}
          </div>
        </div>

        {/*
          The phone's whole toolbar, and what the list on screen adds up to.

          Which orders comes first — the time scope on the left, Filters on
          the right — and the figures under it. Search is not here at all: it
          is in the header beside the wordmark, where it is always on screen
          and costs the page nothing. See `PageSearch`.

          The desktop rail is a column of right-aligned figures meant to be
          compared down its length, which a phone has no room for — but these
          are the numbers that answer "is this a busy fortnight", and that
          question does not stop being asked away from a desk. Tiles rather
          than one line of 11px text, which read as a caption rather than as
          the figures it is.

          The scope is not a tile. It is a control and the three beside it are
          figures, and a fill around it said they were the same kind of thing
          while costing a whole row of height. Four tiles across would not
          have worked either: at 390px a quarter-width tile is about 80px,
          which truncates a five-figure income to "₪18,…".
        */}
        {/*
          The figures lead on a phone (v0.81, the owner's call), above the
          filters rather than under them: they are what the page is opened
          to read, and the filters are what you reach for after. The values
          are 24px, where 17px read as a caption. The income tile takes the
          most room, because a five-figure shekel amount is the one value
          here that needs it — at three equal tiles it truncated.
        */}
        <div className={`grid gap-2 md:hidden ${money ? "grid-cols-[4fr_4fr_7fr]" : "grid-cols-2"}`}>
          {/* Two tiles rather than three on a staff account, which is shown
              no money: a third saying ₪0 would be worse than the gap. */}
          <FigureTile label="Units" value={totals.units.toLocaleString("en-US")} />
          <FigureTile label="Orders" value={String(totals.orders)} />
          {money && <FigureTile label="Income" value={`₪${totals.income.toLocaleString("en-US")}`} />}
        </div>

        {/*
          The filters, **pinned under the header while the list scrolls**
          (v0.81): narrowing the list is something you do from the middle of
          it, and scrolling back to the top to reach a chip lost your place.
          It sticks at `--header-h`, which `Nav` keeps equal to the header's
          real height, and it wears the header's own frosted cream so the
          cards slide under one surface rather than two.
        */}
        <div className="sticky top-[var(--header-h,72px)] z-20 -mx-4 -my-1 bg-cream/95 py-1 backdrop-blur md:hidden">
          {/*
            The desktop toolbar's left group, moved to the phone: the same
            three dropdowns wearing the same three icons. They were behind a
            Filters button while the row also had to hold a search box; the
            search went up to the header in v0.46, and a filter on the
            surface needs no badge to say it is narrowing something.

            **One row that scrolls sideways** (v0.80), bleeding into the
            page gutter so a chip slides off the screen edge — which is what
            says there is another. It wrapped until then, and with four
            chips at 390px that was always: a second row of height spent on
            one chip, above the list the page is for. Each list opens as a
            sheet from the bottom edge — see `Dropdown` — which is what makes
            a scrolling row safe: nothing pops out of it to be clipped.
          */}
          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-4 py-1.5 [&>*]:shrink-0">
            <SelectDropdown
              label="When"
              icon={<CalendarRange size={13} />}
              options={SCOPES}
              value={scope}
              onChange={setScope}
              active={scope !== "all"}
            />
            {/* Whether a customer has paid is money, so the filter goes with
                the column it narrows. */}
            {money && (
              <FilterDropdown
                label="Payment"
                icon={<Wallet size={13} />}
                options={paymentOptions}
                selected={paymentFilter}
                onChange={setPaymentFilter}
              />
            )}
            {/* How they paid is money too — the same rule. */}
            {money && (
              <FilterDropdown
                label="Paid by"
                icon={<CreditCard size={13} />}
                options={methodOptions}
                selected={methodFilter}
                onChange={setMethodFilter}
              />
            )}
            <FilterDropdown
              label="Status"
              icon={<ListChecks size={13} />}
              options={stageOptions}
              selected={stageFilter}
              onChange={setStageFilter}
            />
            {/* The prep sheet, last in the row: the one way to it on a
                staff account's phone, which has no More sheet. */}
            <Link
              href="/prep"
              className="press flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-ink shadow-[inset_0_0_0_1px_var(--color-line)]"
            >
              <ChefHat size={14} aria-hidden />
              Prep
            </Link>
          </div>
        </div>

        {/*
          Add order, as the one thing you might arrive at this page wanting to
          do. Above the bottom bar and clear of the home indicator, because
          "take an order on the spot" is half the reason the phone layout
          exists — in a toolbar it would be one more thing to find.
        */}
        {admin && (
          <button
            onClick={() => setAdding(true)}
            aria-label="Add order"
            className="press fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 flex h-14 w-14 items-center justify-center rounded-full bg-black text-cream shadow-xl md:hidden"
          >
            <Plus size={22} />
          </button>
        )}

      {/*
        The figures ride beside the table and the board in a pane of their
        own on the right, which folds to a rail — not on the calendar, which
        navigates by its own month and would otherwise carry two different
        windows at once, and which wants every pixel of the page for its
        grid. The phone has its own three tiles further up.
      */}
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {/*
            Both halves take the same `inScope` array — the mobile list is a
            renderer, not a second filtering path — and each is hidden at the
            other's width as well as gated on the hook, so neither can flash
            before hydration has an opinion.
          */}
          {/* Said out loud, because the chips above still show their
              choices: a list wider than they describe would otherwise look
              like the filters had stopped working. */}
          {!searching && view !== "calendar" && <DueSoonStrip items={soon} onOpen={setOpenKey} />}
          {searching && inScope.length > 0 && view !== "calendar" && (
            <p className="text-xs font-semibold text-ink-soft" role="status">
              Searching every order — the date window and filters are paused until the search is cleared.
            </p>
          )}
          {view === "table" && inScope.length === 0 && emptyState}
          {view === "table" && mobile && inScope.length > 0 && (
            <div className="md:hidden">
              <OrdersMobileList
                orders={inScope}
                unitsPerPackage={unitsPerPackage}
                onOpen={setOpenKey}
                emptyNote={
                  needle && bySearch.length === 0
                    ? `Nothing matches “${needle}”.`
                    : filtered.length > 0
                      ? `No orders in ${scopeLabel.toLowerCase()}. Try a wider time scope.`
                      : "No orders yet."
                }
              />
            </div>
          )}

          {view === "table" && !mobile && inScope.length > 0 && (
            <OrdersTable
              orders={inScope}
              flavors={flavors}
              packageTypes={packageTypes}
              presets={presets}
              selectedKeys={selectedKeys}
              openKey={openKey}
              onToggleSelect={toggleSelect}
              onToggleAll={toggleAll}
              onChanged={refresh}
              onOpen={setOpenKey}
              onOpenClient={setOpenClientId}
              hidden={hiddenColumns}
              onUndoable={undoToast.show}
              emptyNote={
                // A search that finds nothing is its own answer: pointing
                // at the time scope would send you widening a window that
                // was never the reason the table is empty.
                needle && bySearch.length === 0
                  ? `Nothing matches “${needle}”.`
                  : filtered.length > 0
                    ? `No orders in ${scopeLabel.toLowerCase()}. Try a wider time scope.`
                    : "No orders match these filters."
              }
            />
          )}
          {view === "kanban" && (
            <OrdersKanban
              orders={inScope}
              flavors={flavors}
              packageTypes={packageTypes}
              onChanged={refresh}
              onOpen={setOpenKey}
            />
          )}
          {view === "calendar" && (
            <OrdersCalendar
              orders={filtered}
              flavors={flavors}
              packageTypes={packageTypes}
              mode={calendarMode}
              onOpen={setOpenKey}
            />
          )}
        </div>

        {view !== "calendar" && (
          <aside className="shrink-0 max-md:hidden">
            {figuresFolded ? (
              <PaneRail label="Figures" side="right" onExpand={toggleFigures} />
            ) : (
              <OrdersSummary
                orders={inScope}
                totals={totals}
                previous={previousTotals}
                // A search reaches past the window, so the figures are of
                // the matches and say so, rather than naming a window they
                // no longer describe.
                scopeLabel={searching ? "Matching orders" : scopeLabel}
                comparable={previous !== null && !searching}
                stages={stageIndex}
                unitsPerPackage={unitsPerPackage}
                flavors={flavors}
                onFold={toggleFigures}
              />
            )}
          </aside>
        )}

        </div>

        {/*
          Floating rather than inline: an action bar that appears in the flow
          pushes the table down the moment you tick a row, moving the very
          rows you are selecting.
        */}
        {picked.size > 0 && (
          <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center px-6 max-md:bottom-24">
            <div className="pointer-events-auto flex items-center gap-2 rounded-full bg-black px-4 py-2 text-cream shadow-2xl">
              <span className="text-sm font-semibold">{picked.size} selected</span>

              <span className="mx-1 h-5 w-px bg-cream/25" />
              <BatchSelect
                label="Payment"
                disabled={batchBusy}
                options={PAYMENT_STATUS_LABEL}
                onPick={(status) => runBatch({ action: "paymentStatus", status }, "updated")}
              />
              <BatchSelect
                label="Status"
                disabled={batchBusy}
                options={Object.fromEntries(
                  stages.filter((stage) => !stage.archivedAt).map((stage) => [stage.key, stage.label]),
                )}
                onPick={(status) => runBatch({ action: "productionStatus", status }, "updated")}
              />

              <span className="mx-1 h-5 w-px bg-cream/25" />
              <button
                disabled={batchBusy}
                onClick={() => runBatch({ action: "duplicate" }, "duplicated")}
                className="flex items-center gap-1.5 rounded-full border border-cream/30 px-3 py-1 text-xs font-semibold text-cream transition hover:bg-cream hover:text-ink disabled:opacity-50"
              >
                <Copy size={13} />
                Duplicate
              </button>
              <button
                disabled={batchBusy}
                onClick={batchDelete}
                className="flex items-center gap-1.5 rounded-full border border-red-400/50 px-3 py-1 text-xs font-semibold text-red-300 transition hover:bg-red-500 hover:text-white disabled:opacity-50"
              >
                <Trash2 size={13} />
                Delete
              </button>

              <button
                onClick={() => setSelectedKeys(new Set())}
                aria-label="Clear selection"
                className="ml-1 rounded-full p-1 text-cream/70 transition hover:bg-cream/20 hover:text-cream"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        )}
      </div>
      </FoodCostProvider>
    </PaymentMethodsProvider>
  );
}

function BatchSelect<T extends string>({
  label,
  options,
  onPick,
  disabled,
}: {
  label: string;
  options: Record<T, string>;
  onPick: (value: T) => void;
  disabled: boolean;
}) {
  return (
    <select
      disabled={disabled}
      value=""
      onChange={(e) => e.target.value && onPick(e.target.value as T)}
      className="rounded-full border border-cream/30 bg-transparent px-3 py-1 text-xs font-semibold text-cream outline-none disabled:opacity-50 [&>option]:text-ink"
    >
      <option value="">{label}…</option>
      {(Object.keys(options) as T[]).map((value) => (
        <option key={value} value={value}>
          {options[value]}
        </option>
      ))}
    </select>
  );
}

