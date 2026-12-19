/**
 * Order types, labels, and pure helpers — split out from orders.ts so
 * client components can import them without pulling in orders.ts's
 * server-only dependencies (pg via db.ts, googleapis via googleSheets.ts).
 */


export type PaymentStatus = "unpaid" | "deposit" | "paid" | "comp" | "net40";
/**
 * A key into the owner's `production_stages` list, not a fixed set.
 *
 * It stays a bare string because the stages are editable: what a stage
 * *means* now lives on its row (`countsAsIncome`, `isFinal`) rather than
 * in a union the code can switch on.
 */
export type ProductionStatus = string;

/** One owner-managed production stage. Mirrors the `production_stages` row. */
export interface ProductionStage {
  id: number;
  /** Stored on every order. Fixed at creation, so renaming is free. */
  key: string;
  label: string;
  position: number;
  /**
   * False for a quote. Revenue, the Dashboard and the Biz Plan all skip
   * an order whose stage says this, so "an offer is not a sale" is a
   * property of the stage rather than a name the code tests for.
   */
  countsAsIncome: boolean;
  /** End of the line. The table's stage filter leaves these out by default. */
  isFinal: boolean;
  color: string;
  archivedAt: string | null;
}

/** How many units of one flavour sit inside one package line. */
export interface OrderLineFlavor {
  flavorId: string;
  units: number;
}

/**
 * One line of an order's content: a quantity of one package type, plus
 * the flavour split of *those* packages. An order is a list of these, so
 * "2 small trays of Gin & Tonic + 1 big tray of a mix" is two lines —
 * see schema.sql's order_package_lines for why flavours hang off the
 * line rather than off the order.
 */
export interface OrderPackageLine {
  packageTypeId: string;
  /** Number of packages, not units. */
  quantity: number;
  flavors: OrderLineFlavor[];
  /**
   * A preset's price per package, copied when the preset was applied.
   *
   * Copied rather than looked up so repricing a preset cannot change an
   * order already booked — the same reason the recipe itself is copied
   * (see CLAUDE.md's note on content_presets). Null prices this line per
   * unit from the quantity tiers instead.
   */
  packagePrice?: number | null;
}

/**
 * Whole units split as evenly as a tray allows, with the remainder dealt
 * out one unit at a time. Integer arithmetic because a cube cannot be
 * cut: 50 units across 3 flavours is 17/17/16, never 16.67 each.
 */
export function evenSplit(flavorIds: string[], total: number): OrderLineFlavor[] {
  if (flavorIds.length === 0) return [];
  const base = Math.floor(Math.max(0, total) / flavorIds.length);
  let rest = Math.max(0, total) - base * flavorIds.length;
  return flavorIds.map((flavorId) => {
    const extra = rest > 0 ? 1 : 0;
    rest -= extra;
    return { flavorId, units: base + extra };
  });
}

/**
 * Sets one flavour's units, adding or removing it as needed. Pure, and
 * shared by the order form and Settings' preset editor so the two can't
 * drift on what "set this to zero" means.
 */
export function setFlavorUnits(
  flavors: OrderLineFlavor[],
  flavorId: string,
  units: number,
): OrderLineFlavor[] {
  if (units <= 0) return flavors.filter((f) => f.flavorId !== flavorId);
  if (flavors.some((f) => f.flavorId === flavorId)) {
    return flavors.map((f) => (f.flavorId === flavorId ? { ...f, units } : f));
  }
  return [...flavors, { flavorId, units }];
}

/**
 * Picks a flavour in or out.
 *
 * While `autoSplit` holds, the package is re-divided equally between
 * whatever is now selected — two flavours are halves, three are thirds —
 * which is how a mixed tray gets described out loud. Once someone has set
 * a number by hand the caller turns that off, and a new pick then takes
 * only what is unassigned and leaves the rest alone.
 */
export function toggleFlavorUnits(
  flavors: OrderLineFlavor[],
  flavorId: string,
  { autoSplit, packed }: { autoSplit: boolean; packed: number },
): OrderLineFlavor[] {
  const selected = flavors.some((f) => f.flavorId === flavorId);

  if (autoSplit) {
    const ids = selected
      ? flavors.filter((f) => f.flavorId !== flavorId).map((f) => f.flavorId)
      : [...flavors.map((f) => f.flavorId), flavorId];
    return evenSplit(ids, packed);
  }
  if (selected) return flavors.filter((f) => f.flavorId !== flavorId);

  const remaining = packed - flavors.reduce((sum, f) => sum + f.units, 0);
  if (remaining > 0) return [...flavors, { flavorId, units: remaining }];

  // The tray is already full. Picking a flavour has to put some of it in
  // there — adding a zero-unit row looked like the click had been ignored,
  // and left you hand-reducing another flavour first to make room.
  return makeRoomFor(flavors, flavorId, packed);
}

/**
 * Fits one more flavour into a full package: the newcomer takes an equal
 * share and everything already there is scaled down proportionally into
 * what's left, so a deliberate 70/30 becomes 47/20/33 rather than being
 * flattened to thirds.
 *
 * Largest-remainder rounding, so the parts still add up to the package
 * exactly — plain rounding loses or invents units a cube at a time.
 */
function makeRoomFor(
  flavors: OrderLineFlavor[],
  flavorId: string,
  packed: number,
): OrderLineFlavor[] {
  const assigned = flavors.reduce((sum, f) => sum + f.units, 0);
  // Nothing to take from — an unsized package, or flavours all at zero.
  if (packed <= 0 || assigned <= 0) return [...flavors, { flavorId, units: Math.max(0, packed) }];

  const share = Math.floor(packed / (flavors.length + 1));
  const rest = packed - share;

  const exact = flavors.map((f) => (f.units / assigned) * rest);
  const scaled = flavors.map((f, i) => ({ flavorId: f.flavorId, units: Math.floor(exact[i]) }));

  let spare = rest - scaled.reduce((sum, f) => sum + f.units, 0);
  const byFraction = exact
    .map((value, i) => ({ i, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction);
  for (const { i } of byFraction) {
    if (spare <= 0) break;
    scaled[i].units += 1;
    spare -= 1;
  }

  return [...scaled, { flavorId, units: share }];
}

/**
 * A preset's stored proportions as concrete units of one package.
 *
 * Rounding drift lands on the largest share so a full recipe totals the
 * package exactly — but only when the shares actually add up to 100. A
 * half-finished recipe stays half-empty rather than having the missing
 * 40% dumped onto one flavour.
 */
export function presetUnits(
  shares: { flavorId: number; share: number }[],
  packed: number,
): OrderLineFlavor[] {
  const units = shares.map((s) => ({
    flavorId: String(s.flavorId),
    units: Math.round((s.share / 100) * packed),
  }));
  const totalShare = shares.reduce((sum, s) => sum + s.share, 0);
  const drift = packed - units.reduce((sum, u) => sum + u.units, 0);
  if (units.length > 0 && drift !== 0 && Math.abs(totalShare - 100) < 0.5) {
    const biggest = units.reduce((a, b) => (b.units > a.units ? b : a));
    biggest.units += drift;
  }
  return units;
}

/**
 * The preset a package line matches, if any — by what it holds, not by a
 * stored link.
 *
 * Nothing records which preset an order came from: a preset is *copied*
 * into ordinary lines when applied (see CLAUDE.md), and a stored id would
 * go stale the moment either side was edited, leaving a line labelled as
 * a recipe it no longer holds. Comparing the contents instead is always
 * truthful — and it recognises orders booked before presets carried a
 * name at all, which a stored id never could.
 *
 * A hand-built line that happens to equal a preset is labelled too. That
 * is correct rather than a false positive: it genuinely *is* that mix.
 *
 * Structurally typed so this module stays free of a `settings.ts` import,
 * which would pull server-only code into the browser bundle.
 */
export function matchingPreset<
  T extends { packageTypeId: number; flavors: { flavorId: number; share: number }[] },
>(line: OrderPackageLine, presets: T[], unitsPerPackage: Map<number, number>): T | undefined {
  const packageId = Number(line.packageTypeId);
  // The line's *total*, not one package's worth: a line's flavour units
  // are counted across every package on it (see `linePackedUnits`), so
  // three of a nine-unit preset hold 27 units of the recipe. Comparing
  // against 9 matched only lines of quantity one.
  const packed = linePackedUnits(line, unitsPerPackage);
  if (packed <= 0 || line.flavors.length === 0) return undefined;

  const held = new Map(line.flavors.map((entry) => [entry.flavorId, entry.units]));
  return presets.find((preset) => {
    if (preset.packageTypeId !== packageId) return false;
    // Through presetUnits, so the comparison sees exactly the numbers
    // applying the preset would have produced — rounding drift included.
    const recipe = presetUnits(preset.flavors, packed);
    return (
      recipe.length === held.size &&
      recipe.every((entry) => held.get(entry.flavorId) === entry.units)
    );
  });
}

/**
 * The `id → unitsPerPackage` lookup every unit calculation needs. Built
 * identically at a dozen call sites before this existed.
 */
export function unitsPerPackageMap(
  packageTypes: { id: number; unitsPerPackage: number }[],
): Map<number, number> {
  return new Map(packageTypes.map((p) => [p.id, p.unitsPerPackage]));
}

/** Units this line packs: its package count times that package's size. */
/**
 * Whether a package line is a one-off total rather than a count of
 * packages.
 *
 * Inferred, never stored: a custom total *is* N of the 1-unit package
 * type — same rows, same units — so there is nothing extra to save and an
 * order booked before the distinction existed already reads correctly. A
 * stored flag would only be a second account of the same fact, free to
 * disagree with it.
 *
 * Here rather than in the editor that introduced it, because every other
 * renderer of a line needs the same answer: without it a line of 260
 * reads as "260x 1 units" in the folded summary, the Orders table's hover
 * card, the Kanban chips and the tray caption.
 */
export function isCustomLine(
  line: Pick<OrderPackageLine, "packageTypeId">,
  unitsPerPackage: Map<number, number>,
): boolean {
  return unitsPerPackage.get(Number(line.packageTypeId)) === 1;
}

/**
 * How to name a package line: "3 x Small tray", or just its total when
 * the line is a one-off amount for one event.
 */
export function packageLineLabel(
  line: Pick<OrderPackageLine, "packageTypeId" | "quantity">,
  unitsPerPackage: Map<number, number>,
  packageName: string,
): string {
  if (isCustomLine(line, unitsPerPackage)) {
    return `${line.quantity.toLocaleString("en-US")} units`;
  }
  return `${line.quantity}× ${packageName}`;
}

export function linePackedUnits(line: OrderPackageLine, unitsPerPackage: Map<number, number>): number {
  return line.quantity * (unitsPerPackage.get(Number(line.packageTypeId)) ?? 0);
}

/** Units on this line that have been given a flavour. */
export function lineAssignedUnits(line: OrderPackageLine): number {
  return line.flavors.reduce((sum, entry) => sum + entry.units, 0);
}

/**
 * Units this line packs but hasn't assigned a flavour to. Negative when
 * the flavours overshoot — callers that only want the gap should clamp,
 * but the sign is what tells the form which way it is out of balance.
 */
export function lineRemainingUnits(line: OrderPackageLine, unitsPerPackage: Map<number, number>): number {
  return linePackedUnits(line, unitsPerPackage) - lineAssignedUnits(line);
}

/** Total units in an order — the packed size of every line. */
export function orderUnits(lines: OrderPackageLine[], unitsPerPackage: Map<number, number>): number {
  return lines.reduce((sum, line) => sum + linePackedUnits(line, unitsPerPackage), 0);
}

/**
 * Units per flavour across the whole order. A flavour can appear on more
 * than one line (a mix in both a small and a big tray), so entries are
 * merged rather than concatenated — callers chart this directly and
 * would otherwise draw the same flavour twice.
 */
export function orderFlavorUnits(lines: OrderPackageLine[]): OrderLineFlavor[] {
  const totals = new Map<string, number>();
  for (const line of lines) {
    for (const entry of line.flavors) {
      totals.set(entry.flavorId, (totals.get(entry.flavorId) ?? 0) + entry.units);
    }
  }
  return [...totals].map(([flavorId, units]) => ({ flavorId, units }));
}

export interface Order {
  /** DB row id. Every order is a DB row — Sheet rows are imported (see sheetImport.ts). */
  key: string;
  /**
   * Where the order originally came from. Provenance only: an imported
   * order is an ordinary editable DB row like any other, and both kinds
   * store their date the same way.
   */
  source: "sheet" | "db";
  /** "YYYY-MM-DD". */
  date: string;
  customer: string;
  /**
   * Which client this order belongs to, or null for one booked before the
   * client list existed and never linked since. `customer` stays free text
   * beside it — the same rule `customerType` follows, so a Sheet import
   * can never be rejected by a name not on the list.
   */
  clientId: number | null;
  customerType: string;
  location: string;
  /**
   * When the event starts, "HH:MM" (24-hour, Israel time), or null when
   * nobody has said. With it the order sits in a calendar at its hour;
   * without, it is an all-day event as before (v0.98, migration 038).
   */
  eventTime: string | null;
  /**
   * When the delivery is due, "HH:MM", or null. Read only while the order
   * has a delivery (`hasDelivery`); it becomes a calendar event of its own.
   */
  deliveryTime: string | null;
  /**
   * The Sheet's פירוט cell, exactly as imported. **Legacy and unread** —
   * migration 004 folded this text into `notes`, which is the editable
   * field the UI shows, and the importer now does the same for new rows.
   * Kept as the untouched original so the fold-in stays auditable, same
   * as order_overrides and order_content_lines. Don't add reads of it.
   */
  details: string;
  guests: number | null;
  /**
   * Legacy and unread: displays became a list (see `displays`), and
   * migration 012 folded every mirror count into an `order_displays` row.
   * Kept so that fold-in stays auditable.
   */
  mirrors: number | null;
  displays: OrderDisplay[];
  waitresses: number | null;
  kosher: boolean;
  packageLines: OrderPackageLine[];
  /**
   * What the jelly itself costs. The extras below are charged on top —
   * see `orderTotal`, which is what the order is actually worth.
   */
  totalAmount: number;
  deliveryCost: number | null;
  /** Which destination was picked, or null for a hand-typed amount. */
  deliveryOptionId: number | null;
  /** Legacy, like `mirrors` above — `displayCost` replaced it. */
  mirrorsCost: number | null;
  displayCost: number | null;
  waitressCost: number | null;
  kosherCost: number | null;
  /**
   * A discount off the whole order — a percentage of it when
   * `discountIsPercent`, shekels otherwise. Zero means none.
   *
   * Two fields rather than one resolved amount: "10% off" and "₪10 off"
   * are different promises, and keeping only the shekels would lose which
   * was agreed the moment anything else on the order changed.
   */
  discount: number;
  discountIsPercent: boolean;
  /** How VAT applies to this order — see `VAT_MODES`. */
  vatMode: VatMode;
  /**
   * The rate in percent (18, not 0.18), copied onto the order when it is
   * created rather than looked up at read time. Rates change; an order
   * booked at one must not silently reprice when the country changes the
   * other. The same copy-not-link rule a preset's price follows.
   */
  vatRate: number;
  deposit: number;
  paymentStatus: PaymentStatus;
  /**
   * How the customer paid — an id into the owner's payment methods (the
   * list expenses already use), or null when nobody has said. Informational
   * only: no figure is computed from it, VAT included.
   */
  paymentMethodId: number | null;
  /** Never null: `orders.production_status` is NOT NULL DEFAULT 'queue'. */
  productionStatus: ProductionStatus;
  notes: string;
  /** True when best-effort parsing of a Sheet row's פירוט text found little/nothing reliable. */
  needsReview: boolean;
  /**
   * When the row last changed, as the database reports it.
   *
   * A form sends this back with its save and the UPDATE matches on it, so
   * a save built from values that have since moved on changes nothing and
   * says so — see `StaleWriteError` in orders.ts. Two people work this
   * dashboard and a save writes the whole row: without this the later save
   * silently wins.
   */
  updatedAt: string;
  /**
   * Who saved it last, by name — empty for a row last touched before this
   * was recorded. A name rather than a staff id on purpose: it says who
   * did it *at the time* and keeps saying so if they are later renamed.
   */
  updatedBy: string;
}

/**
 * Every money column of an order, as one name.
 *
 * Stated as a `Pick` of `Order` rather than a list of its own, so a money
 * column added later is either in here or is a deliberate omission —
 * never a field that quietly fell out of the set because two lists had to
 * be kept in step. It is what a staff account's save has put back from
 * the stored row (see redact.ts) and what `getOrderMoney` reads.
 */
export type OrderMoney = Pick<
  Order,
  | "totalAmount"
  | "deliveryCost"
  | "deliveryOptionId"
  | "mirrorsCost"
  | "displayCost"
  | "waitressCost"
  | "kosherCost"
  | "discount"
  | "discountIsPercent"
  | "vatMode"
  | "vatRate"
  | "deposit"
  | "paymentStatus"
  | "paymentMethodId"
>;

/**
 * `OrderMoney` plus each stored package line's copied preset price, in line
 * order — the price is money too, and a staff save has to carry it over
 * rather than take it from the body (see `withStoredMoney`).
 */
export type StoredMoney = OrderMoney & {
  packageLines: Pick<OrderPackageLine, "packageTypeId" | "packagePrice">[];
};

export interface OrderInput {
  date: string;
  customer: string;
  /**
   * Which client this order belongs to, or null for one booked before the
   * client list existed and never linked since. `customer` stays free text
   * beside it — the same rule `customerType` follows, so a Sheet import
   * can never be rejected by a name not on the list.
   */
  clientId: number | null;
  customerType: string;
  location: string;
  /**
   * When the event starts, "HH:MM" (24-hour, Israel time), or null when
   * nobody has said. With it the order sits in a calendar at its hour;
   * without, it is an all-day event as before (v0.98, migration 038).
   */
  eventTime: string | null;
  /**
   * When the delivery is due, "HH:MM", or null. Read only while the order
   * has a delivery (`hasDelivery`); it becomes a calendar event of its own.
   */
  deliveryTime: string | null;
  guests: number | null;
  /**
   * Legacy and unread: displays became a list (see `displays`), and
   * migration 012 folded every mirror count into an `order_displays` row.
   * Kept so that fold-in stays auditable.
   */
  mirrors: number | null;
  displays: OrderDisplay[];
  waitresses: number | null;
  kosher: boolean;
  packageLines: OrderPackageLine[];
  totalAmount: number;
  deliveryCost: number | null;
  /** Which destination was picked, or null for a hand-typed amount. */
  deliveryOptionId: number | null;
  /** Legacy, like `mirrors` above — `displayCost` replaced it. */
  mirrorsCost: number | null;
  displayCost: number | null;
  waitressCost: number | null;
  kosherCost: number | null;
  /** See `Order.discount` — a percentage of the order, or shekels off it. */
  discount: number;
  discountIsPercent: boolean;
  /** How VAT applies to this order — see `VAT_MODES`. */
  vatMode: VatMode;
  /**
   * The rate in percent (18, not 0.18), copied onto the order when it is
   * created rather than looked up at read time. Rates change; an order
   * booked at one must not silently reprice when the country changes the
   * other. The same copy-not-link rule a preset's price follows.
   */
  vatRate: number;
  deposit: number;
  paymentStatus: PaymentStatus;
  /**
   * How the customer paid — an id into the owner's payment methods (the
   * list expenses already use), or null when nobody has said. Informational
   * only: no figure is computed from it, VAT included.
   */
  paymentMethodId: number | null;
  productionStatus: ProductionStatus;
  notes: string;
}

/**
 * The extras an order can be charged for, each paired with the field that
 * says whether it applies at all. Declared once so the order sheet, the
 * total and any future consumer can't disagree about what counts.
 *
 * `applies` is the gate: a cost box only appears once the thing itself is
 * on the order, so an order with no mirrors never shows a mirrors price.
 */
/**
 * Delivery is stored as a nullable cost rather than a flag: `null` is no
 * delivery, and `0` is "we deliver, no charge" — a real case and a
 * different answer. These two say so once, so no caller has to remember
 * that a 0 written for "no" silently promises free delivery.
 */
export function hasDelivery(order: Pick<OrderInput, "deliveryCost">): boolean {
  return order.deliveryCost !== null;
}

/**
 * Turns delivery on or off, and records which destination was picked.
 *
 * `optionId` null with delivery on is the hand-typed case: delivered, but
 * not to anywhere on the list, so the amount is whatever is entered.
 * Turning delivery off clears both — a destination on an order that is
 * not being delivered is a leftover, not a fact.
 */
export function withDelivery<T extends Pick<OrderInput, "deliveryCost" | "deliveryOptionId">>(
  order: T,
  on: boolean,
  optionId: number | null = null,
): T {
  if (!on) return { ...order, deliveryCost: null, deliveryOptionId: null };
  // Keeps a price already agreed, and opens at zero rather than guessing.
  return { ...order, deliveryCost: order.deliveryCost ?? 0, deliveryOptionId: optionId };
}

/**
 * What the displays on an order come to, at the owner's list prices.
 *
 * Named rather than written inline in ORDER_EXTRAS because both
 * `standard` and `rate` need it, and referring to the array from inside
 * its own literal makes its inferred type circular — every member then
 * degrades to `any` and the table stops type-checking its own entries.
 */
function displayTotal(order: OrderInput, rates: Rates): number {
  const priceById = new Map(rates.displayOptions.map((o) => [o.id, o.price]));
  return order.displays.reduce(
    (sum, entry) => sum + (priceById.get(entry.optionId) ?? 0) * entry.quantity,
    0,
  );
}

/** The price of the destination an order is being delivered to, if any. */
function deliveryRate(order: OrderInput, rates: Rates): number {
  return rates.deliveryOptions.find((option) => option.id === order.deliveryOptionId)?.price ?? 0;
}

export const ORDER_EXTRAS = [
  {
    // Gated on the cost being set at all rather than on a separate flag:
    // null is "no delivery", and 0 is "we deliver, no charge" — a real
    // case and a different answer.
    id: "delivery",
    label: "Delivery",
    cost: "deliveryCost",
    // No flat rate of its own, like Display: what a delivery costs is a
    // property of where it is going, and `delivery_options` is where the
    // owner says so. There used to be a single `delivery` rate in Add-on
    // prices as well, which meant the same number was set in two places
    // and the destinations were the half that could actually be right.
    priceKey: null,
    applies: (order: OrderInput) => hasDelivery(order),
    // The chosen destination's price, and nothing when delivery is on
    // without one — "Other" is exactly the case where nobody has said yet
    // what the trip costs, so the amount is hand-typed from blank rather
    // than pre-filled with a rate that means nothing.
    standard: deliveryRate,
    rate: deliveryRate,
  },
  {
    id: "display",
    label: "Display",
    cost: "displayCost",
    // No flat rate of its own: each display option carries a price, and an
    // order can hold several at once. This is why `standard` exists rather
    // than a `priceKey` every extra multiplies — see `Rates`.
    priceKey: null,
    applies: (order: OrderInput) => displayCount(order.displays) > 0,
    standard: displayTotal,
    // Priced from its own list, so what it "would" cost is the same sum.
    rate: displayTotal,
  },
  {
    id: "waitress",
    label: "Waitressing",
    cost: "waitressCost",
    priceKey: "waitress",
    per: "per waitress",
    applies: (order: OrderInput) => (order.waitresses ?? 0) > 0,
    standard: (order: OrderInput, rates: Rates) => rates.prices.waitress * (order.waitresses ?? 0),
    rate: (_order: OrderInput, rates: Rates) => rates.prices.waitress,
  },
  {
    id: "kosher",
    label: "Kosher",
    cost: "kosherCost",
    priceKey: "kosher",
    per: "flat",
    applies: (order: OrderInput) => order.kosher,
    standard: (order: OrderInput, rates: Rates) => rates.prices.kosher,
    rate: (_order: OrderInput, rates: Rates) => rates.prices.kosher,
  },
] as const satisfies readonly {
  id: string;
  label: string;
  cost: keyof OrderInput;
  /** Null when the extra prices itself from a list rather than a flat rate. */
  priceKey: PriceKey | null;
  /**
   * How the rate is charged, for the Add-on prices pane. Only a flat rate
   * has one — `PRICE_FIELDS` skips every extra whose `priceKey` is null,
   * so a `per` beside one could never be read.
   */
  per?: string;
  applies: (order: OrderInput) => boolean;
  /** What the whole extra comes to at the standard rate. */
  standard: (order: OrderInput, rates: Rates) => number;
  /**
   * The single figure to name as "the standard rate" beside the amount —
   * per waitress, per destination, and so on.
   *
   * Its own member rather than something the caller derives by branching
   * on `priceKey`: `priceKey` says whether the extra appears in the Add-on
   * prices pane, which is a different question, and two of the four now
   * answer null to it. With this, adding a fifth extra is one more entry
   * here rather than one more entry plus a ternary in the money rail.
   */
  rate: (order: OrderInput, rates: Rates) => number;
}[];

/** How many display items an order carries in total, across its options. */
export function displayCount(displays: OrderDisplay[]): number {
  return displays.reduce((sum, entry) => sum + entry.quantity, 0);
}

/**
 * The owner's standard rates, kept in the `prices` table and edited in
 * Settings → Lists.
 *
 * A fixed set of keys rather than a list the owner adds to: each one is
 * wired to a specific field on the order, so a sixth key would have
 * nothing to price. `unit` is the odd one out — it multiplies the units
 * the Content tab packs rather than a count on the Details tab.
 */
/**
 * `vat_rate` sits with the prices because it is the same kind of thing —
 * an owner-editable number the money is computed from — even though it is
 * a percentage rather than an amount. It is deliberately *not* in
 * PRICE_FIELDS: that list drives the add-on pane, and VAT is not an add-on.
 */
export type PriceKey = UnitTierKey | "waitress" | "kosher" | "vat_rate";

export type Prices = Record<PriceKey, number>;

/** Prices nothing. What a database with no `prices` rows would mean. */
export const ZERO_PRICES: Prices = {
  unit_100: 0,
  unit_200: 0,
  unit_500: 0,
  unit_max: 0,
  waitress: 0,
  kosher: 0,
  vat_rate: 0,
};

/**
 * A named thing with a price, from one of the owner's lists.
 *
 * Displays and delivery destinations are different things that happen to
 * be recorded the same way, so they share the shape — and with it the
 * Settings pane and the CRUD in settings.ts. The aliases below are what
 * make a call site say which list it means.
 */
export interface PricedOption {
  id: number;
  name: string;
  price: number;
  position: number;
  archivedAt: string | null;
}

/** One thing an order can be displayed on. An order can carry several. */
export type DisplayOption = PricedOption;

/** Where an order is delivered to. An order picks at most one. */
export type DeliveryOption = PricedOption;

/** How many of one display option an order carries. */
export interface OrderDisplay {
  optionId: number;
  quantity: number;
}

/**
 * Everything the standard rates are made of.
 *
 * Bundled rather than passed as two arguments because they travel
 * together — every caller that prices an order needs both, and the next
 * priced thing should be able to join without changing five signatures.
 */
export interface Rates {
  prices: Prices;
  displayOptions: DisplayOption[];
  deliveryOptions: DeliveryOption[];
}

export type UnitTierKey = "unit_100" | "unit_200" | "unit_500" | "unit_max";

/**
 * What a unit of jelly costs, by how many the order is for.
 *
 * Ordered smallest first and matched on the first tier the order fits in,
 * so the boundaries read the way they are written: 100 units is priced at
 * the "up to 100" rate, 101 at the next one up.
 *
 * Only lines with no price of their own use these — a line copied from a
 * preset carries the preset's package price instead (see `jellyTotal`).
 */
export const UNIT_TIERS = [
  { key: "unit_100", label: "Up to 100", upTo: 100 },
  { key: "unit_200", label: "101 – 200", upTo: 200 },
  { key: "unit_500", label: "201 – 500", upTo: 500 },
  { key: "unit_max", label: "501 and up", upTo: Number.POSITIVE_INFINITY },
] as const satisfies readonly { key: UnitTierKey; label: string; upTo: number }[];

export function unitTierFor(units: number): UnitTierKey {
  return (UNIT_TIERS.find((tier) => units <= tier.upTo) ?? UNIT_TIERS[UNIT_TIERS.length - 1]).key;
}

/**
 * The add-on rates, for Settings' "Add-on prices" pane and the hint beside
 * an auto-filled amount. Derived from ORDER_EXTRAS so declaring an extra
 * there gives it a rate here.
 *
 * Jelly is not in this list: it is priced by quantity tier, which is its
 * own pane (see `UNIT_TIERS`).
 */
export const PRICE_FIELDS: { key: PriceKey; label: string; per: string }[] = ORDER_EXTRAS.flatMap(
  (extra) =>
    extra.priceKey === null ? [] : [{ key: extra.priceKey, label: extra.label, per: extra.per }],
);

/**
 * How VAT applies to an order or an expense.
 *
 * Three, because three different things are true of different rows and no
 * single amount says which: a price quoted before VAT, a price the
 * customer pays with VAT already inside it, and a transaction VAT never
 * touched — everything this business did before it registered.
 */
export type VatMode = "included" | "added" | "exempt";

/**
 * When the business registered for VAT — the same boundary migration 015
 * stamped the back catalogue with. Anything earlier was genuinely exempt,
 * which is why a period spanning it cannot be converted with one divisor.
 */
export const VAT_REGISTERED_FROM = "2026-06-23";

export const VAT_MODES: { id: VatMode; label: string; hint: string }[] = [
  { id: "included", label: "VAT included", hint: "The price already contains VAT" },
  { id: "added", label: "+ VAT", hint: "VAT is added on top of the price" },
  { id: "exempt", label: "No VAT", hint: "VAT does not apply" },
];

/**
 * What VAT comes to on an agreed amount, and what that amount grows to.
 *
 * Kept as one helper taking a plain number so an expense can use it
 * without pretending to be an order. Both figures are rounded to whole
 * shekels and `net` is derived by subtraction, so the three always add up
 * on screen rather than being off by a rounding step.
 */
export function vatOn(
  amount: number,
  mode: VatMode,
  rate: number,
  /**
   * Places to round to: 0 (whole shekels) for an order, whose prices are
   * whole; 2 for an expense (v0.107), where a ₪12.50 receipt rounded to
   * whole shekels lost up to fifty agorot of VAT a row.
   */
  decimals = 0,
): {
  net: number;
  vat: number;
  gross: number;
} {
  const scale = 10 ** decimals;
  const round = (n: number) => Math.round(n * scale) / scale;
  const factor = 1 + rate / 100;
  if (mode === "exempt" || !rate) return { net: amount, vat: 0, gross: amount };
  if (mode === "added") {
    const gross = round(amount * factor);
    return { net: amount, vat: round(gross - amount), gross };
  }
  // Included: the amount is what the customer pays, VAT already inside.
  const net = round(amount / factor);
  return { net, vat: round(amount - net), gross: amount };
}

/** `vatOn` to the agora, for an expense — see its `decimals`. */
export function expenseVat(amount: number, mode: VatMode, rate: number) {
  return vatOn(amount, mode, rate, 2);
}

/**
 * The jelly plus every extra that applies, before any discount.
 *
 * An extra is only counted when the thing itself is on the order, so
 * clearing the display count also drops its price rather than leaving a
 * charge for something no longer being supplied.
 */
export function orderSubtotal(order: OrderInput | Order): number {
  return ORDER_EXTRAS.reduce(
    (sum, extra) => sum + (extra.applies(order) ? (order[extra.cost] ?? 0) : 0),
    order.totalAmount,
  );
}

/**
 * What the discount comes to in shekels.
 *
 * A percentage is taken off the *whole* order rather than off the jelly
 * alone — that is what "10% off" means when it is offered to a customer.
 * Rounded here so the figure shown and the figure billed are the same
 * number.
 */
export function orderDiscount(order: OrderInput | Order): number {
  if (!order.discount) return 0;
  const off = order.discountIsPercent
    ? (orderSubtotal(order) * order.discount) / 100
    : order.discount;
  // Never more than the order is worth: a discount bigger than the total
  // is a typo, and paying the customer back is not what was meant.
  return Math.min(Math.round(off), orderSubtotal(order));
}

/**
 * What the order is worth, discount applied.
 *
 * Every figure downstream — the Kanban card, the hover card, the summary
 * rail's income, the Biz Plan's revenue — goes through this rather than
 * adding the parts up itself, so a discount cannot be respected in one
 * place and forgotten in another.
 */
export function orderTotal(order: OrderInput | Order): number {
  return orderVatOn(order).gross;
}

/**
 * The agreed figure before VAT is reasoned about: jelly plus extras, less
 * the discount. Under `added` this is what the customer was quoted; under
 * `included` it is what they pay. What separates the two is `vatMode`,
 * which is why nothing downstream should use this directly — take
 * `orderTotal` for what is charged and `orderNet` for what is earned.
 */
function orderAgreed(order: OrderInput | Order): number {
  return orderSubtotal(order) - orderDiscount(order);
}

export function orderVatOn(order: OrderInput | Order): ReturnType<typeof vatOn> {
  return vatOn(orderAgreed(order), order.vatMode ?? "included", order.vatRate ?? 0);
}

/** The VAT on the order, in shekels. */
export function orderVat(order: OrderInput | Order): number {
  return orderVatOn(order).vat;
}

/**
 * What the order earns the business, VAT removed.
 *
 * This — not `orderTotal` — is what a financial report should sum: VAT
 * collected is money held for the state, not income. The two differ by
 * nothing at all on an exempt order, which is exactly why the mode has to
 * be stored per order rather than assumed for a period.
 */
export function orderNet(order: OrderInput | Order): number {
  return orderVatOn(order).net;
}

/**
 * The order with every un-overridden amount filled in from the owner's
 * standard rates: jelly at the unit price, and each extra at its rate
 * times however many of it the order has.
 *
 * Pure, and applied as a *derived* value rather than written into the
 * form's state — `draft` stays what was typed, and this is what gets
 * shown and saved. That is what keeps the money side correct when the
 * Content tab changes the unit count on a tab the user isn't looking at,
 * with no effect to run and nothing to keep in step.
 *
 * `overridden` holds the keys someone has typed an amount into by hand.
 * Those are left exactly as they are — a rate is a starting point, and an
 * agreed price has to survive changing the guest count.
 *
 * An extra that doesn't apply is skipped rather than zeroed, so turning
 * mirrors off and on again doesn't wipe a price that was agreed.
 */
export function repriceOrder(
  order: OrderInput,
  rates: Rates,
  overridden: ReadonlySet<AmountKey>,
  jelly: number,
): OrderInput {
  const priced = { ...order };
  if (!overridden.has("jelly")) priced.totalAmount = jelly;
  for (const extra of ORDER_EXTRAS) {
    if (overridden.has(extra.id) || !extra.applies(order)) continue;
    priced[extra.cost] = Math.round(extra.standard(order, rates));
  }
  return priced;
}

/**
 * Does this order count as money the business has made?
 *
 * Answered by the order's *stage*, not by its name: a quote has a price on
 * it but nobody has agreed to pay it, and which stages mean that is the
 * owner's call now. Stated here rather than at each call site so the
 * Orders rail, the Dashboard and the Biz Plan cannot drift on what a sale
 * is.
 *
 * An unknown stage counts. A stage key with no row is a data problem, and
 * quietly dropping the order's money would hide it.
 */
export function isBooked(
  order: Pick<Order, "productionStatus">,
  stages: Map<string, ProductionStage>,
): boolean {
  return stages.get(order.productionStatus)?.countsAsIncome ?? true;
}

/**
 * Booked and not finished: still work for the kitchen, and still money worth
 * chasing. The prep sheet and the due-soon reminder both ask exactly this.
 */
export function isOpen(
  order: Pick<Order, "productionStatus">,
  stages: Map<string, ProductionStage>,
): boolean {
  return isBooked(order, stages) && !stages.get(order.productionStatus)?.isFinal;
}

/** `key → stage`, for the lookups above. */
export function stageMap(stages: ProductionStage[]): Map<string, ProductionStage> {
  return new Map(stages.map((stage) => [stage.key, stage]));
}

/**
 * What the jelly on an order comes to.
 *
 * A line copied from a preset carries that preset's price per package and
 * is billed at `price × quantity`, whatever it holds. Every other line is
 * billed per unit at the tier the **whole order** falls into, so a
 * customer buying 600 units across three trays gets the 500-and-up rate
 * on all of them rather than three separate small-order rates.
 */
export function jellyTotal(
  lines: OrderPackageLine[],
  unitsPerPackage: Map<number, number>,
  prices: Prices,
): number {
  const unitRate = prices[unitTierFor(orderUnits(lines, unitsPerPackage))];
  return Math.round(
    lines.reduce(
      (sum, line) =>
        sum +
        (line.packagePrice !== null && line.packagePrice !== undefined
          ? line.packagePrice * line.quantity
          : unitRate * linePackedUnits(line, unitsPerPackage)),
      0,
    ),
  );
}

/**
 * What can be typed over on the money side: the jelly amount, or one of
 * the extras by id.
 *
 * Keyed by the *amount* rather than by a rate key, because the two do not
 * line up — jelly has four rates and one amount, and Display has a whole
 * list of rates behind one amount.
 */
export type AmountKey = "jelly" | (typeof ORDER_EXTRAS)[number]["id"];

/** Still owed once the deposit is taken off the full total. */
export function orderBalance(order: OrderInput | Order): number {
  return orderTotal(order) - order.deposit;
}

/**
 * What is actually left to collect: the balance, unless the payment status
 * already says nothing is — "Paid in full" or "Free / comp". The status
 * wins because it is what someone set on purpose, while the deposit is
 * often never typed in at all: a Sheet-imported order read as paid from
 * its cell colour has deposit 0, and the bare balance called its whole
 * total still owed right beside a green "Paid in full" badge (v0.78.2).
 * Net+40 still owes — that is the point of the term.
 */
export function stillDue(order: OrderInput | Order): number {
  if (order.paymentStatus === "paid" || order.paymentStatus === "comp") return 0;
  return Math.max(0, orderBalance(order));
}

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid: "Unpaid",
  deposit: "Deposit paid",
  paid: "Paid in full",
  comp: "Free / comp",
  net40: "Net+40 days",
};

/**
 * What a payment status is worn as — beside the label it colours, rather
 * than in whichever component happened to draw the first badge. The table
 * and the phone card both read it, so the two cannot disagree about what
 * "Deposit paid" looks like.
 *
 * Class strings in `lib` are the same call `icons.ts` makes: this is data
 * about a closed enum, not styling a component chose.
 */
export const PAYMENT_BADGE_CLASS: Record<PaymentStatus, string> = {
  unpaid: "chip-neutral bg-black/5 text-ink-soft",
  deposit: "keeps-color bg-tile-peach text-ink",
  paid: "keeps-color bg-tile-sage text-ink",
  comp: "keeps-color bg-tile-lavender text-ink",
  net40: "keeps-color bg-tile-mint text-ink",
};

/**
 * The badge for a stored status, falling back for one that names no known
 * status — the same rule `PAYMENT_STATUS_LABEL`'s callers follow, since
 * the column is database text and not really a union.
 */
export function paymentBadgeClass(status: string): string {
  return PAYMENT_BADGE_CLASS[status as PaymentStatus] ?? PAYMENT_BADGE_CLASS.unpaid;
}


/**
 * Every order date is "YYYY-MM-DD" (see db.ts's DATE type parser
 * override). Sheet rows arrive as "D/M" and are given a year at import
 * time — see sheetImport.ts for why the year is never surfaced.
 */
function parseIsoDate(isoDate: string): { month: number; day: number } | null {
  const match = isoDate.trim().match(/^\d{4}-(\d{2})-(\d{2})$/);
  return match ? { month: Number(match[1]), day: Number(match[2]) } : null;
}

export function orderMonth(order: Order): number | null {
  return parseIsoDate(order.date)?.month ?? null;
}

/** Day-of-month an order falls on — for chronological sort within a month. */
export function orderDay(order: Order): number | null {
  return parseIsoDate(order.date)?.day ?? null;
}

/**
 * "D/M", the way the business writes dates in the Sheet. The stored year
 * is an artefact of `orders.date` being a real DATE column — the Sheet
 * has no year and the app never works in more than one (see
 * sheetImport.ts), so showing it would be inventing precision.
 */
export function formatOrderDate(isoDate: string): string {
  const parsed = parseIsoDate(isoDate);
  return parsed ? `${parsed.day}/${parsed.month}` : isoDate;
}

// UTC, because `new Date("2026-12-03")` is midnight UTC: read in a zone
// west of Greenwich it was the day before (v0.107).
const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const WEEKDAY_LONG = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });

function weekdayWith(format: Intl.DateTimeFormat, isoDate: string): string {
  const parsed = new Date(isoDate);
  return Number.isNaN(parsed.getTime()) ? "" : format.format(parsed);
}

/** "Thursday" — `orderWeekday` in full, for the table's day label. */
export function orderWeekdayLong(isoDate: string): string {
  return weekdayWith(WEEKDAY_LONG, isoDate);
}

/**
 * A date as the `YYYY-MM-DD` an order's date is stored in, in local time.
 * One copy for the time scopes, the table's day column and the phone's
 * headings, so none of them can disagree about which day it is.
 */
export function isoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Today, as `isoDate` writes it — what "Today" is compared against. */
export function todayIso(): string {
  return isoDate(new Date());
}

/**
 * "Thu", for the day headings on the phone's order list.
 *
 * Which day of the week an order falls on is most of what a work queue is
 * read for, and D/M alone does not say it.
 *
 * Unlike `formatOrderDate` this **does** depend on the stored year, which
 * for a Sheet-imported order is the year it was imported rather than the
 * year it happened (see sheetImport.ts). For this season's orders — every
 * one anybody is working from — the year is right and so is the weekday;
 * on an old imported order it can be wrong, which is the price of showing
 * it at all. Empty rather than wrong-looking if the date cannot be read.
 */
export function orderWeekday(isoDate: string): string {
  return weekdayWith(WEEKDAY, isoDate);
}
