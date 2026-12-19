import { getDb, NotFoundError } from "./db";
import { isoStamp } from "./stamp";
import {
  type OrderDisplay,
  type PaymentStatus,
  type ProductionStatus,
  type VatMode,
  type OrderLineFlavor,
  type OrderPackageLine,
  type Order,
  type OrderInput,
  type OrderMoney,
  type StoredMoney,
} from "./orderTypes";

// Re-exported so existing server-side call sites (`@/lib/orders`) keep
// working unchanged — client components should import these (and the
// pure orderMonth/orderDay helpers) from `@/lib/orderTypes` directly to
// avoid pulling this module's server-only deps into a client bundle.
export type { PaymentStatus, ProductionStatus, OrderLineFlavor, OrderPackageLine, Order, OrderInput, OrderMoney };
export {
  PAYMENT_STATUS_LABEL,
  orderMonth,
  orderDay,
  orderUnits,
  orderFlavorUnits,
  linePackedUnits,
  lineAssignedUnits,
  lineRemainingUnits,
} from "./orderTypes";

/**
 * Fields editable one at a time from the Orders table's inline cells.
 * Every order is a DB row now (Sheet rows are imported, see
 * sheetImport.ts), so these are just column names — unlike the old
 * override path, which could only patch Sheet-sourced orders.
 */
export type EditableField =
  | "date"
  | "customer"
  | "customerType"
  | "location"
  | "guests"
  | "mirrors"
  | "waitresses"
  | "kosher"
  | "deliveryCost"
  | "mirrorsCost"
  | "waitressCost"
  | "kosherCost"
  | "totalAmount"
  | "deposit"
  | "paymentStatus"
  | "paymentMethodId"
  | "productionStatus"
  | "notes";

const COLUMN_FOR_FIELD: Record<EditableField, string> = {
  date: "date",
  customer: "customer",
  customerType: "customer_type",
  location: "location",
  guests: "guests",
  mirrors: "mirrors",
  waitresses: "waitresses",
  kosher: "kosher",
  deliveryCost: "delivery_cost",
  mirrorsCost: "mirrors_cost",
  waitressCost: "waitress_cost",
  kosherCost: "kosher_cost",
  totalAmount: "total_amount",
  deposit: "deposit",
  paymentStatus: "payment_status",
  paymentMethodId: "payment_method_id",
  productionStatus: "production_status",
  notes: "notes",
};

/**
 * Thrown when a write is built from a version of the row that has since
 * changed — someone else saved it while this form was open.
 *
 * Refusing is the whole point: a save here writes every column, so
 * applying it would take the other person's edit with it, silently and
 * with nothing left to notice it by.
 */
export class StaleWriteError extends Error {
  constructor(what: string) {
    super(`Someone else changed this ${what} while you had it open.`);
    this.name = "StaleWriteError";
  }
}

/**
 * Why a guarded write matched no row: the order is gone (deleted, or never
 * was), which is a 404, or it is there and moved on, which is the 409 the
 * caller can recover from by reloading. Asked only after a write failed,
 * so the common path costs nothing.
 */
async function staleOrGone(id: number): Promise<Error> {
  const { rows } = await getDb().query("SELECT 1 FROM orders WHERE id = $1 AND deleted_at IS NULL", [id]);
  return rows.length === 0
    ? new NotFoundError("This order has been deleted. Reload to see the list as it is now.")
    : new StaleWriteError("order");
}

/** Patches individual fields on one order, leaving its content lines untouched. */
export async function updateOrderFields(
  id: number,
  patch: Partial<Record<EditableField, string | number | boolean | null>>,
  expectedUpdatedAt?: string,
  editor?: string,
): Promise<string | null> {
  const entries = (Object.entries(patch) as [EditableField, string | number | boolean | null][]).filter(
    ([field]) => field in COLUMN_FOR_FIELD,
  );
  if (entries.length === 0) return null;

  const db = getDb();
  const assignments = entries.map(([field], i) => `${COLUMN_FOR_FIELD[field]} = $${i + 2}`);
  const values: unknown[] = [id, ...entries.map(([, value]) => value)];
  const editorAt = bind(values, editor ?? null);
  // The guard is optional so a caller with no version to offer — a batch
  // action over rows it never opened — still writes, rather than every
  // caller having to fake a timestamp to get through.
  const guard = expectedUpdatedAt ? ` AND updated_at = ${bind(values, expectedUpdatedAt)}` : "";
  const { rows } = await db.query(
    `UPDATE orders SET ${assignments.join(", ")}, updated_at = now(), updated_by = ${editorAt} WHERE id = $1 AND deleted_at IS NULL${guard} RETURNING id, updated_at`,
    values,
  );
  // No row matched: either it moved on (the guard) or it has been
  // deleted, and either way the edit was made against a copy that is gone.
  if (rows.length === 0) throw await staleOrGone(id);
  // The new version, so a second quick edit on the same row can send it
  // rather than the one the page was drawn with (which is now stale).
  return isoStamp((rows[0] as { updated_at: string }).updated_at);
}

interface DbOrderRow {
  id: number;
  date: string;
  customer: string;
  client_id: number | null;
  customer_type: string | null;
  location: string | null;
  /** TIME columns (migration 038) — "19:30:00", absent before it is run. */
  event_time?: string | null;
  delivery_time?: string | null;
  guests: number | null;
  mirrors: number | null;
  waitresses: number | null;
  kosher: boolean;
  delivery_cost: string | null;
  delivery_option_id: number | null;
  mirrors_cost: string | null;
  display_cost: string | null;
  waitress_cost: string | null;
  kosher_cost: string | null;
  discount: string;
  discount_is_percent: boolean;
  vat_mode: VatMode;
  vat_rate: string | null;
  total_amount: string;
  deposit: string;
  payment_status: PaymentStatus;
  /**
   * Undefined rather than null until migration 031 has run — `SELECT *`
   * simply has no such column — which the mapping reads as "not said".
   */
  payment_method_id?: number | null;
  production_status: ProductionStatus;
  notes: string | null;
  sheet_row: number | null;
  details: string | null;
  needs_review: boolean;
  /** timestamptz comes back from the driver as a Date, not a string. */
  updated_at: string | Date;
  updated_by: string | null;
}

interface DbPackageLineRow {
  id: number;
  order_id: number;
  package_type_id: number;
  quantity: number;
  package_price: string | null;
  position: number;
}

interface DbDisplayRow {
  order_id: number;
  display_option_id: number;
  quantity: number;
}

interface DbLineFlavorRow {
  line_id: number;
  flavor_id: number;
  units: number;
  position: number;
}

/**
 * Nests flat line and flavour rows into the shape the app works in.
 * Shared by every read path so the two-query fetch is written once.
 */
function nestPackageLines(
  lineRows: DbPackageLineRow[],
  flavorRows: DbLineFlavorRow[],
): Map<number, OrderPackageLine[]> {
  const flavorsByLine = new Map<number, OrderLineFlavor[]>();
  for (const row of [...flavorRows].sort((a, b) => a.position - b.position)) {
    const list = flavorsByLine.get(row.line_id) ?? [];
    list.push({ flavorId: String(row.flavor_id), units: row.units });
    flavorsByLine.set(row.line_id, list);
  }

  const linesByOrder = new Map<number, OrderPackageLine[]>();
  for (const row of [...lineRows].sort((a, b) => a.position - b.position)) {
    const list = linesByOrder.get(row.order_id) ?? [];
    list.push({
      packageTypeId: String(row.package_type_id),
      quantity: row.quantity,
      flavors: flavorsByLine.get(row.id) ?? [],
      packagePrice: money(row.package_price),
    });
    linesByOrder.set(row.order_id, list);
  }
  return linesByOrder;
}

/** NUMERIC arrives as a string, and an unset cost stays null rather than becoming 0. */
function money(value: string | null): number | null {
  return value !== null ? Number(value) : null;
}

/** Groups the flat join rows by order, for the read paths below. */
function nestDisplays(rows: DbDisplayRow[]): Map<number, OrderDisplay[]> {
  const byOrder = new Map<number, OrderDisplay[]>();
  for (const row of rows) {
    const list = byOrder.get(row.order_id) ?? [];
    list.push({ optionId: row.display_option_id, quantity: row.quantity });
    byOrder.set(row.order_id, list);
  }
  return byOrder;
}

/**
 * A TIME column as "HH:MM". Postgres answers "19:30:00"; the form, the
 * calendar and the cards all want the minutes and no more. Null for an
 * unset time — and for a database still waiting for migration 038, where
 * the column is not there at all.
 */
function clockTime(value: string | null | undefined): string | null {
  return value ? value.slice(0, 5) : null;
}

function mapDbOrder(
  row: DbOrderRow,
  packageLines: OrderPackageLine[],
  displays: OrderDisplay[],
): Order {
  return {
    key: String(row.id),
    source: row.sheet_row !== null ? "sheet" : "db",
    date: row.date,
    customer: row.customer,
    clientId: row.client_id,
    customerType: row.customer_type ?? "",
    location: row.location ?? "",
    eventTime: clockTime(row.event_time),
    deliveryTime: clockTime(row.delivery_time),
    details: row.details ?? "",
    guests: row.guests,
    mirrors: row.mirrors,
    displays,
    waitresses: row.waitresses,
    kosher: row.kosher ?? false,
    packageLines,
    totalAmount: Number(row.total_amount),
    deliveryCost: money(row.delivery_cost),
    deliveryOptionId: row.delivery_option_id,
    mirrorsCost: money(row.mirrors_cost),
    displayCost: money(row.display_cost),
    waitressCost: money(row.waitress_cost),
    kosherCost: money(row.kosher_cost),
    discount: Number(row.discount),
    discountIsPercent: row.discount_is_percent,
    vatMode: row.vat_mode ?? "included",
    vatRate: Number(row.vat_rate ?? 0),
    deposit: Number(row.deposit),
    paymentStatus: row.payment_status,
    paymentMethodId: row.payment_method_id ?? null,
    productionStatus: row.production_status,
    notes: row.notes ?? "",
    needsReview: row.needs_review,
    updatedAt: isoStamp(row.updated_at),
    updatedBy: row.updated_by ?? "",
  };
}

/**
 * Every order, from Postgres alone. Sheet rows land here via
 * sheetImport.ts, so there is no read-time merge and no live Sheet call
 * on the render path any more.
 */
export async function getOrders(): Promise<Order[]> {
  const db = getDb();
  const [{ rows: orderRows }, { rows: lineRows }, { rows: flavorRows }, { rows: displayRows }] =
    await Promise.all([
      // Deleted orders are put aside, not destroyed — see migration 024.
      // Every read of orders filters them out; the importer is the one
      // exception, and says why where it does it.
      db.query<DbOrderRow>("SELECT * FROM orders WHERE deleted_at IS NULL ORDER BY date DESC, id DESC"),
      db.query<DbPackageLineRow>("SELECT * FROM order_package_lines"),
      db.query<DbLineFlavorRow>("SELECT * FROM order_package_line_flavors"),
      db.query<DbDisplayRow>("SELECT * FROM order_displays"),
    ]);

  const linesByOrder = nestPackageLines(lineRows, flavorRows);
  const displaysByOrder = nestDisplays(displayRows);
  return orderRows.map((row) =>
    mapDbOrder(row, linesByOrder.get(row.id) ?? [], displaysByOrder.get(row.id) ?? []),
  );
}

/**
 * One order by id, or null — the same shape `getOrders` builds, for the
 * public payment pages (v0.99.7), which need one row and should not read
 * every order to find it.
 */
export async function getOrderById(id: number): Promise<Order | null> {
  const db = getDb();
  const [{ rows: orderRows }, { rows: lineRows }, { rows: flavorRows }, { rows: displayRows }] =
    await Promise.all([
      db.query<DbOrderRow>("SELECT * FROM orders WHERE id = $1 AND deleted_at IS NULL", [id]),
      db.query<DbPackageLineRow>("SELECT * FROM order_package_lines WHERE order_id = $1", [id]),
      db.query<DbLineFlavorRow>(
        `SELECT f.* FROM order_package_line_flavors f
           JOIN order_package_lines l ON l.id = f.line_id
          WHERE l.order_id = $1`,
        [id],
      ),
      db.query<DbDisplayRow>("SELECT * FROM order_displays WHERE order_id = $1", [id]),
    ]);
  const row = orderRows[0];
  if (!row) return null;
  return mapDbOrder(row, nestPackageLines(lineRows, flavorRows).get(row.id) ?? [], nestDisplays(displayRows).get(row.id) ?? []);
}

/** Every money column of one order, and nothing else — see `OrderMoney`. */
const MONEY_COLUMNS =
  "total_amount, delivery_cost, delivery_option_id, mirrors_cost, display_cost, waitress_cost, kosher_cost, discount, discount_is_percent, vat_mode, vat_rate, deposit, payment_status, payment_method_id";

/**
 * What an order costs, on its own.
 *
 * Read for one reason: a staff account's save carries the whole order but
 * must not carry its money, so the route puts these back from the stored
 * row (see `withStoredMoney` in redact.ts). A narrow select rather than a
 * whole-order read because that is all it needs — there is no point
 * fetching the package lines and their flavours to copy a deposit across.
 */
export async function getOrderMoney(id: number): Promise<(StoredMoney & { updatedAt: string }) | null> {
  const { rows } = await getDb().query<
    DbOrderRow & { lines: { package_type_id: number; package_price: number | null }[] }
  >(
    // The lines' copied preset prices ride along in the same round trip.
    `SELECT ${MONEY_COLUMNS}, updated_at,
            COALESCE((SELECT json_agg(json_build_object('package_type_id', l.package_type_id,
                                                       'package_price', l.package_price)
                                      ORDER BY l.position)
                        FROM order_package_lines l WHERE l.order_id = orders.id), '[]') AS lines
       FROM orders WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    totalAmount: Number(row.total_amount ?? 0),
    deliveryCost: row.delivery_cost === null ? null : Number(row.delivery_cost),
    deliveryOptionId: row.delivery_option_id === null ? null : Number(row.delivery_option_id),
    mirrorsCost: row.mirrors_cost === null ? null : Number(row.mirrors_cost),
    displayCost: row.display_cost === null ? null : Number(row.display_cost),
    waitressCost: row.waitress_cost === null ? null : Number(row.waitress_cost),
    kosherCost: row.kosher_cost === null ? null : Number(row.kosher_cost),
    discount: Number(row.discount ?? 0),
    discountIsPercent: !!row.discount_is_percent,
    vatMode: (row.vat_mode ?? "included") as OrderMoney["vatMode"],
    vatRate: Number(row.vat_rate ?? 0),
    deposit: Number(row.deposit ?? 0),
    paymentStatus: (row.payment_status ?? "unpaid") as OrderMoney["paymentStatus"],
    paymentMethodId: row.payment_method_id ?? null,
    packageLines: row.lines.map((line) => ({
      packageTypeId: String(line.package_type_id),
      packagePrice: line.package_price === null ? null : Number(line.package_price),
    })),
    updatedAt: isoStamp(row.updated_at),
  };
}

/**
 * Set-at-a-time status writes and deletes. One statement over `= ANY()`
 * rather than a query per id: every db.query is its own HTTP round trip
 * (see db.ts), so a select-all batch would otherwise fire ~80 of them at
 * once. Each returns the number of rows actually affected, which is what
 * lets callers report partial success.
 */
async function affectedRows(text: string, params: unknown[]): Promise<number> {
  const { rows } = await getDb().query<{ id: number }>(text, params);
  return rows.length;
}

// A batch action is an edit like any other, so it stamps the row the same
// way a form save does — otherwise "last edited by" would quietly skip the
// changes made from the toolbar.
export function setPaymentStatusMany(
  ids: number[],
  status: PaymentStatus,
  editor?: string,
): Promise<number> {
  return affectedRows(
    "UPDATE orders SET payment_status = $1, updated_at = now(), updated_by = $3 WHERE id = ANY($2) AND deleted_at IS NULL RETURNING id",
    [status, ids, editor ?? null],
  );
}

export function setProductionStatusMany(
  ids: number[],
  status: ProductionStatus,
  editor?: string,
): Promise<number> {
  return affectedRows(
    "UPDATE orders SET production_status = $1, updated_at = now(), updated_by = $3 WHERE id = ANY($2) AND deleted_at IS NULL RETURNING id",
    [status, ids, editor ?? null],
  );
}

/**
 * Puts orders aside. They keep their id, their package lines and their
 * client, so restoring one brings back the same order rather than a copy
 * of it — which is what makes "Undo" honest and what a re-insert could
 * never be.
 *
 * Already-deleted rows are excluded so the count is what this action did,
 * not how many ids were passed.
 */
export function deleteOrdersMany(ids: number[], editor?: string): Promise<number> {
  // Stamped like every other batch action (v0.107), and `updated_at` moves
  // so a form left open on the order answers 409 rather than editing it.
  return affectedRows(
    `UPDATE orders SET deleted_at = now(), updated_at = now(), updated_by = $2
      WHERE id = ANY($1) AND deleted_at IS NULL RETURNING id`,
    [ids, editor ?? null],
  );
}

/** The other direction, for the Undo beside "3 orders deleted". */
export function restoreOrdersMany(ids: number[], editor?: string): Promise<number> {
  return affectedRows(
    `UPDATE orders SET deleted_at = NULL, updated_at = now(), updated_by = $2
      WHERE id = ANY($1) AND deleted_at IS NOT NULL RETURNING id`,
    [ids, editor ?? null],
  );
}

/**
 * Flattens the nested package lines into parallel arrays for `unnest()` —
 * Neon's HTTP driver has no interactive multi-statement transactions (see
 * db.ts), so an order and its content are written atomically via a single
 * SQL statement with chained CTEs instead of BEGIN/COMMIT.
 *
 * Flavours are flattened alongside their line's `position` rather than a
 * line id, because the ids don't exist until the statement runs. The
 * insert joins the two back together on that position, which works
 * because a position is unique within one order.
 */
function toLineArrays(input: OrderInput) {
  const lines = input.packageLines;
  const flavors = lines.flatMap((line, linePosition) =>
    line.flavors.map((entry, position) => ({ linePosition, entry, position })),
  );
  return {
    packageTypeIds: lines.map((l) => Number(l.packageTypeId)),
    quantities: lines.map((l) => l.quantity),
    packagePrices: lines.map((l) => l.packagePrice ?? null),
    linePositions: lines.map((_, i) => i),
    flavorLinePositions: flavors.map((f) => f.linePosition),
    flavorIds: flavors.map((f) => Number(f.entry.flavorId)),
    flavorUnits: flavors.map((f) => f.entry.units),
    flavorPositions: flavors.map((f) => f.position),
    displayOptionIds: input.displays.map((d) => d.optionId),
    displayQuantities: input.displays.map((d) => d.quantity),
  };
}

/**
 * The order the array parameters are bound in.
 *
 * Same reason as ORDER_FIELDS above: the statements below used to number
 * their own `$n` by hand, so inserting one array meant renumbering every
 * later reference in two statements — and SQL runs a mis-numbered
 * statement perfectly happily.
 */
const LINE_ARRAYS = [
  "packageTypeIds",
  "quantities",
  "packagePrices",
  "linePositions",
  "flavorLinePositions",
  "flavorIds",
  "flavorUnits",
  "flavorPositions",
  "displayOptionIds",
  "displayQuantities",
] as const;

type LineArrays = ReturnType<typeof toLineArrays>;

/** `$n` for each array, given how many placeholders precede the first one. */
function arrayPlaceholders(offset: number): Record<(typeof LINE_ARRAYS)[number], string> {
  return Object.fromEntries(LINE_ARRAYS.map((name, i) => [name, after(offset + i)])) as Record<
    (typeof LINE_ARRAYS)[number],
    string
  >;
}

const arrayValues = (arrays: LineArrays) => LINE_ARRAYS.map((name) => arrays[name]);

/**
 * Every column an order writes, paired with where its value comes from.
 *
 * One list, because everything below is derived from it: the INSERT's
 * column list, its `$n` placeholders, the UPDATE's `SET col = $n` clause,
 * the values array, and the offset the line and flavour arrays start at.
 * Adding a column used to mean editing four of those in exact agreement,
 * and SQL runs a mis-numbered statement perfectly happily — writing a
 * quantity into a flavour id and saying nothing.
 */
const ORDER_FIELDS: { column: string; value: (input: OrderInput) => unknown }[] = [
  { column: "date", value: (i) => i.date },
  { column: "customer", value: (i) => i.customer },
  { column: "client_id", value: (i) => i.clientId },
  { column: "customer_type", value: (i) => i.customerType },
  { column: "location", value: (i) => i.location },
  // Migration 038. Every save writes them, so it must be run before this
  // ships; the read path above survives without them (SELECT * just lacks
  // the columns, and clockTime reads that as "not set").
  { column: "event_time", value: (i) => i.eventTime },
  { column: "delivery_time", value: (i) => i.deliveryTime },
  { column: "guests", value: (i) => i.guests },
  { column: "mirrors", value: (i) => i.mirrors },
  { column: "waitresses", value: (i) => i.waitresses },
  { column: "kosher", value: (i) => i.kosher },
  { column: "delivery_cost", value: (i) => i.deliveryCost },
  { column: "delivery_option_id", value: (i) => i.deliveryOptionId },
  { column: "mirrors_cost", value: (i) => i.mirrorsCost },
  { column: "waitress_cost", value: (i) => i.waitressCost },
  { column: "kosher_cost", value: (i) => i.kosherCost },
  { column: "discount", value: (i) => i.discount },
  { column: "discount_is_percent", value: (i) => i.discountIsPercent },
  { column: "vat_mode", value: (i) => i.vatMode },
  { column: "vat_rate", value: (i) => i.vatRate },
  { column: "display_cost", value: (i) => i.displayCost },
  { column: "total_amount", value: (i) => i.totalAmount },
  { column: "deposit", value: (i) => i.deposit },
  { column: "payment_status", value: (i) => i.paymentStatus },
  { column: "payment_method_id", value: (i) => i.paymentMethodId },
  { column: "production_status", value: (i) => i.productionStatus },
  { column: "notes", value: (i) => i.notes },
];

const ORDER_COLUMNS = ORDER_FIELDS.map((f) => f.column).join(", ");
const ORDER_PLACEHOLDERS = ORDER_FIELDS.map((_, i) => `$${i + 1}`).join(", ");
const ORDER_ASSIGNMENTS = ORDER_FIELDS.map((f, i) => `${f.column} = $${i + 1}`).join(", ");

function orderValues(input: OrderInput) {
  return ORDER_FIELDS.map((f) => f.value(input));
}

/**
 * Appends a value and names the placeholder it just took.
 *
 * `Array.push` returns the new length, which is also the 1-based `$n` of
 * what was pushed — true, and not obvious, and restated at six call sites
 * before it had a name. Anything appended past a statement's fixed values
 * goes through here.
 */
export function bind(values: unknown[], value: unknown): string {
  return `$${values.push(value)}`;
}

/** `after(1)` is the first placeholder past the order's own values. */
const after = (offset: number) => `$${ORDER_FIELDS.length + offset}`;

export async function createOrder(input: OrderInput, editor?: string): Promise<Order> {
  const db = getDb();
  const arrays = toLineArrays(input);
  const $ = arrayPlaceholders(1);
  // Appended past the order's values and the line arrays, so it cannot
  // collide with either — the same push-and-name trick updateOrder uses.
  const values: unknown[] = [...orderValues(input), ...arrayValues(arrays)];
  const editorAt = bind(values, editor ?? null);

  const { rows } = await db.query<DbOrderRow>(
    `WITH new_order AS (
       INSERT INTO orders (${ORDER_COLUMNS}, updated_by)
       VALUES (${ORDER_PLACEHOLDERS}, ${editorAt})
       RETURNING *
     ), new_lines AS (
       INSERT INTO order_package_lines (order_id, package_type_id, quantity, package_price, position)
       SELECT new_order.id, t.pkg, t.qty, t.price, t.pos
       FROM new_order, unnest(${$.packageTypeIds}::int[], ${$.quantities}::int[], ${$.packagePrices}::numeric[], ${$.linePositions}::int[]) AS t(pkg, qty, price, pos)
       RETURNING id, position
     ), new_flavors AS (
       INSERT INTO order_package_line_flavors (line_id, flavor_id, units, position)
       SELECT new_lines.id, f.flavor_id, f.units, f.pos
       FROM unnest(${$.flavorLinePositions}::int[], ${$.flavorIds}::int[], ${$.flavorUnits}::int[], ${$.flavorPositions}::int[]) AS f(line_pos, flavor_id, units, pos)
       JOIN new_lines ON new_lines.position = f.line_pos
       RETURNING 1
     ), new_displays AS (
       INSERT INTO order_displays (order_id, display_option_id, quantity)
       SELECT new_order.id, d.option_id, d.qty
       FROM new_order, unnest(${$.displayOptionIds}::int[], ${$.displayQuantities}::int[]) AS d(option_id, qty)
       RETURNING 1
     )
     SELECT * FROM new_order`,
    values,
  );
  return mapDbOrder(rows[0], input.packageLines, input.displays);
}

export async function updateOrder(
  id: number,
  input: OrderInput,
  /**
   * The `updatedAt` the form was built from. Pass it and the write is
   * refused if the row has moved on since; omit it and the write applies
   * unconditionally, which is what a caller with no version in hand — the
   * batch actions — needs.
   */
  expectedUpdatedAt?: string,
  /** Who is saving, for the "last edited by" line. */
  editor?: string,
): Promise<Order> {
  const db = getDb();
  const arrays = toLineArrays(input);
  // The id takes the first slot past the order's own values, so the
  // arrays start one later.
  const $ = arrayPlaceholders(2);
  const orderId = after(1);
  const values: unknown[] = [...orderValues(input), id, ...arrayValues(arrays)];
  // Whoever is signed in, recorded as a name — see migration 025.
  const editorAt = bind(values, editor ?? null);

  /*
   * The guard, and why it is repeated on every CTE below rather than
   * stated once on the UPDATE.
   *
   * A stale UPDATE simply matches nothing — but the deletes and inserts
   * that follow are separate statements against the same tables, with no
   * data dependency on it. Left alone they would happily wipe the order's
   * package lines and write this form's version of them while the order
   * row itself kept the other person's values: the worst of both saves.
   * `EXISTS (SELECT 1 FROM updated_order)` makes each of them depend on
   * the UPDATE having matched, so a stale save is a no-op in full.
   */
  const fresh = expectedUpdatedAt ? ` AND updated_at = ${bind(values, expectedUpdatedAt)}` : "";
  // Unconditional: a deleted order matches nothing either, guard or no
  // guard, and its lines must not be rewritten behind it.
  const applied = " AND EXISTS (SELECT 1 FROM updated_order)";

  const { rows } = await db.query<DbOrderRow>(
    `WITH updated_order AS (
       UPDATE orders SET ${ORDER_ASSIGNMENTS}, updated_at = now(), updated_by = ${editorAt}
       WHERE id = ${orderId} AND deleted_at IS NULL${fresh}
       RETURNING *
     ), deleted_lines AS (
       -- Flavour rows go with them, via ON DELETE CASCADE.
       DELETE FROM order_package_lines WHERE order_id = ${orderId}${applied}
       RETURNING 1
     ), deleted_displays AS (
       DELETE FROM order_displays WHERE order_id = ${orderId}${applied}
       RETURNING 1
     ), new_lines AS (
       INSERT INTO order_package_lines (order_id, package_type_id, quantity, package_price, position)
       SELECT ${orderId}, t.pkg, t.qty, t.price, t.pos
       FROM unnest(${$.packageTypeIds}::int[], ${$.quantities}::int[], ${$.packagePrices}::numeric[], ${$.linePositions}::int[]) AS t(pkg, qty, price, pos)
       -- always-true condition on deleted_lines: CTEs with no data dependency
       -- between them run in an unspecified order, so this forces the delete
       -- to happen before the insert (otherwise it could wipe out the new rows)
       WHERE (SELECT count(*) FROM deleted_lines) >= 0${applied}
       RETURNING id, position
     ), new_flavors AS (
       -- No such guard needed here: the join on new_lines is a real data
       -- dependency, so this cannot run before the lines exist — and if the
       -- save was stale, new_lines is empty and so is this.
       INSERT INTO order_package_line_flavors (line_id, flavor_id, units, position)
       SELECT new_lines.id, f.flavor_id, f.units, f.pos
       FROM unnest(${$.flavorLinePositions}::int[], ${$.flavorIds}::int[], ${$.flavorUnits}::int[], ${$.flavorPositions}::int[]) AS f(line_pos, flavor_id, units, pos)
       JOIN new_lines ON new_lines.position = f.line_pos
       RETURNING 1
     ), new_displays AS (
       INSERT INTO order_displays (order_id, display_option_id, quantity)
       SELECT ${orderId}, d.option_id, d.qty
       FROM unnest(${$.displayOptionIds}::int[], ${$.displayQuantities}::int[]) AS d(option_id, qty)
       -- Same guard, same reason: nothing links these to the delete above.
       WHERE (SELECT count(*) FROM deleted_displays) >= 0${applied}
       RETURNING 1
     )
     SELECT * FROM updated_order`,
    values,
  );
  if (rows.length === 0) throw await staleOrGone(id);
  return mapDbOrder(rows[0], input.packageLines, input.displays);
}

export async function deleteOrder(id: number): Promise<void> {
  await deleteOrdersMany([id]);
}

export async function duplicateOrder(id: number, editor?: string): Promise<Order> {
  const db = getDb();
  const [{ rows: orderRows }, { rows: lineRows }, { rows: flavorRows }, { rows: displayRows }] =
    await Promise.all([
      db.query<DbOrderRow>("SELECT * FROM orders WHERE id = $1 AND deleted_at IS NULL", [id]),
      db.query<DbPackageLineRow>("SELECT * FROM order_package_lines WHERE order_id = $1", [id]),
      db.query<DbLineFlavorRow>(
        `SELECT f.* FROM order_package_line_flavors f
         JOIN order_package_lines l ON l.id = f.line_id
         WHERE l.order_id = $1`,
        [id],
      ),
      db.query<DbDisplayRow>("SELECT * FROM order_displays WHERE order_id = $1", [id]),
    ]);
  const source = orderRows[0];
  if (!source) throw new Error(`Order ${id} not found`);

  return createOrder({
    date: source.date,
    customer: source.customer,
    clientId: source.client_id,
    customerType: source.customer_type ?? "",
    location: source.location ?? "",
    eventTime: clockTime(source.event_time),
    deliveryTime: clockTime(source.delivery_time),
    guests: source.guests,
    mirrors: source.mirrors,
    displays: nestDisplays(displayRows).get(id) ?? [],
    waitresses: source.waitresses,
    kosher: source.kosher ?? false,
    packageLines: nestPackageLines(lineRows, flavorRows).get(id) ?? [],
    totalAmount: Number(source.total_amount),
    deliveryCost: money(source.delivery_cost),
    deliveryOptionId: source.delivery_option_id,
    displayCost: money(source.display_cost),
    mirrorsCost: money(source.mirrors_cost),
    waitressCost: money(source.waitress_cost),
    kosherCost: money(source.kosher_cost),
    discount: Number(source.discount),
    discountIsPercent: source.discount_is_percent,
    vatMode: source.vat_mode ?? "included",
    vatRate: Number(source.vat_rate ?? 0),
    // A copy is a new booking (v0.107): nothing has been paid on it yet, or
    // a duplicated paid order would read "Paid in full" with nothing owed
    // and the due-soon reminder would never chase it.
    deposit: 0,
    paymentStatus: "unpaid",
    paymentMethodId: null,
    productionStatus: source.production_status,
    notes: source.notes ?? "",
  }, editor);
}
