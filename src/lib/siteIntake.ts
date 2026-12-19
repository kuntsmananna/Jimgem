/**
 * Orders placed on the public website (gem-bites.com), after the customer
 * has paid there. Pure helpers — no database — so the mapping is testable.
 *
 * The site and this app name things differently, so a site product maps to
 * a package size (units per package) and, where there is one, the content
 * preset whose recipe fills it. Presets are matched by name at intake time,
 * so no ids are hard-coded: rename a preset here and the mapping, below,
 * is the only thing to change.
 */
import type { OrderInput } from "@/lib/orderTypes";
import { isIsoDate } from "@/lib/validate";

export interface SiteItem {
  id: string;
  /** The flavour key the customer chose, for a box sold in flavours (single-9). */
  flavor: string;
  name: string;
  qty: number;
  price: number;
}

export interface SiteOrder {
  /** The site's own order number, e.g. GEMS-AB12CD. Also the dedupe key. */
  orderId: string;
  /** Summit's payment id, kept in the notes for the reconciliation. */
  paymentId: string;
  items: SiteItem[];
  first: string;
  last: string;
  phone: string;
  email: string;
  delivery: "משלוח" | "איסוף";
  pickup: string;
  street: string;
  city: string;
  /** ISO date YYYY-MM-DD. */
  date: string;
  notes: string;
  coupon: string;
  /** What the customer actually paid, shekels, incl. shipping. */
  total: number;
  shipping: number;
}

/** Site product id -> package size and the preset (by name) that fills it. */
export const SITE_PRODUCTS: Record<string, { units: number; preset: string | null }> = {
  "signature-30": { units: 30, preset: "30 Mix" },
  "fresh-30": { units: 30, preset: "Gems Fresh box" },
  "hot-30": { units: 30, preset: "GEMS Hot Box" },
  "mocktail-12": { units: 12, preset: "12 Mocktail" },
  "mocktail-12-offer": { units: 12, preset: "12 Mocktail" },
  "mix-12": { units: 12, preset: "12 Mix" },
  "fresh-12": { units: 12, preset: "12 Fresh" },
  "hot-12": { units: 12, preset: "12 Hot box" },
  "mix-9": { units: 9, preset: "9 Mix" },
  "single-9": { units: 9, preset: null },
};

/** For a box sold in flavours: which preset (by name) each flavour key fills. null = no recipe in the app yet. */
export const SITE_FLAVOR_PRESETS: Record<string, Record<string, string | null>> = {
  "single-9": {
    jasmine: "9 Jasmine",
    gt: "9 Gin & Tonic",
    midori: "9 Midori Sour",
    lychee: "9 Lychee Martini",
    margarita: "9 Spicy Margarita",
    "vodka-berry": "9 Vodka Berry",
    kir: "9 Kir Royale",
    arak: null,
  },
};

/** An own-property lookup, so a key like "constructor" or "__proto__" finds nothing instead of Object's members. */
function own<T>(table: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

const SITE_NOTE_PREFIX = "הזמנה מהאתר";

/** The marker written into notes; also what a repeat delivery is matched on. */
export function siteMarker(orderId: string): string {
  return `${SITE_NOTE_PREFIX} ${orderId}`;
}

/** The customer as one name, for the order and for the client record. */
export function customerName(o: Pick<SiteOrder, "first" | "last">): string {
  return `${o.first} ${o.last}`.trim();
}

/** A shekel amount a website order can carry: finite, not negative, not absurd. */
function isAmount(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 10_000_000;
}

export function parseSiteOrder(body: unknown): SiteOrder | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof b[k] === "string" ? (b[k] as string).trim() : "");
  const orderId = str("orderId");
  if (!/^[A-Za-z0-9-]{3,40}$/.test(orderId)) return "orderId is missing or malformed.";
  if (!isIsoDate(str("date"))) return "date must be a real YYYY-MM-DD date.";
  const delivery = str("delivery");
  if (delivery !== "משלוח" && delivery !== "איסוף") return "delivery must be משלוח or איסוף.";
  if (!Array.isArray(b.items) || b.items.length === 0 || b.items.length > 50) return "items are missing.";
  const items: SiteItem[] = [];
  for (const raw of b.items as Record<string, unknown>[]) {
    const qty = Number(raw?.qty);
    const price = Number(raw?.price);
    // Finite and bounded (v0.107): `!(x >= 0)` let Infinity through.
    if (typeof raw?.id !== "string" || !Number.isInteger(qty) || qty < 1 || qty > 500 || !isAmount(price)) {
      return "an item is malformed.";
    }
    items.push({ id: raw.id, flavor: typeof raw.flavor === "string" ? raw.flavor.trim().toLowerCase().slice(0, 40) : "", name: String(raw.name ?? raw.id).slice(0, 120), qty, price });
  }
  const total = Number(b.total);
  const shipping = Number(b.shipping ?? 0);
  if (!isAmount(total) || !isAmount(shipping)) return "total is malformed.";
  const first = str("first");
  if (!first && !str("last")) return "the customer's name is missing.";
  return {
    orderId,
    paymentId: str("paymentId"),
    items,
    first,
    last: str("last"),
    phone: str("phone").slice(0, 30),
    email: str("email").slice(0, 120),
    delivery,
    pickup: str("pickup").slice(0, 120),
    street: str("street").slice(0, 160),
    city: str("city").slice(0, 80),
    date: str("date"),
    notes: str("notes").slice(0, 1000),
    coupon: str("coupon").slice(0, 40),
    total,
    shipping,
  };
}

/** What the lookups found in the database, by lower-cased name. */
export interface SiteLookups {
  packageTypeByUnits: Map<number, number>;
  /** preset name (lower-case) -> its flavours as percent shares. */
  presets: Map<string, { flavorId: number; share: number }[]>;
  cardMethodId: number | null;
  clientId: number | null;
}

/** Splits `units` over shares, whole cubes, remainder dealt one cube at a time from the first share. */
export function unitsFromShares(shares: { flavorId: number; share: number }[], units: number) {
  const sum = shares.reduce((s, x) => s + x.share, 0) || 1;
  const out = shares.map((x) => ({ flavorId: String(x.flavorId), units: Math.floor((units * x.share) / sum) }));
  let rest = units - out.reduce((s, x) => s + x.units, 0);
  for (let i = 0; rest > 0 && out.length; i = (i + 1) % out.length, rest--) out[i].units++;
  return out;
}

export function buildOrderInput(
  o: SiteOrder,
  lk: SiteLookups,
  opts: { vatRate: number; orderType: string; stageKey?: string },
): { input: OrderInput; unmapped: string[] } | { error: string } {
  const unmapped: string[] = [];
  const packageLines: OrderInput["packageLines"] = [];
  for (const it of o.items) {
    const map = own(SITE_PRODUCTS, it.id);
    if (!map) {
      unmapped.push(`${it.qty} × ${it.name}`);
      continue;
    }
    const typeId = lk.packageTypeByUnits.get(map.units);
    if (typeId == null) return { error: `No package type with ${map.units} units in the app.` };
    // A box sold in flavours is filled from the flavour's own preset. No flavour, an unknown one, or one
    // without a recipe yet is booked as an empty line and flagged for a person.
    const flavored = own(SITE_FLAVOR_PRESETS, it.id);
    const presetName = flavored ? (own(flavored, it.flavor) ?? null) : map.preset;
    const shares = presetName ? lk.presets.get(presetName.toLowerCase()) : undefined;
    if (presetName && !shares) unmapped.push(`${it.qty} × ${it.name} (no recipe "${presetName}")`);
    else if (flavored && !presetName) unmapped.push(`${it.qty} × ${it.name} (${it.flavor ? "no recipe for this flavour" : "no flavour given"})`);
    packageLines.push({
      packageTypeId: String(typeId),
      quantity: it.qty,
      packagePrice: it.price,
      flavors: shares ? unitsFromShares(shares, map.units * it.qty) : [],
    });
  }
  // The order's jelly price is what the products cost after any coupon;
  // shipping is its own column.
  const products = Math.max(0, o.total - o.shipping);
  const where = o.delivery === "משלוח" ? [o.street, o.city].filter(Boolean).join(", ") : o.pickup;
  const notes = [
    siteMarker(o.orderId),
    o.paymentId ? `Summit ${o.paymentId}` : "",
    `${o.delivery}${where ? `: ${where}` : ""}`,
    o.phone ? `טלפון ${o.phone}` : "",
    o.email,
    o.coupon ? `קופון ${o.coupon}` : "",
    o.notes ? `הערת לקוח: ${o.notes}` : "",
    unmapped.length ? `לבדיקה, פריטים שלא מופו: ${unmapped.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
  return {
    unmapped,
    input: {
      date: o.date,
      customer: customerName(o),
      clientId: lk.clientId,
      customerType: opts.orderType,
      location: where,
      eventTime: null,
      deliveryTime: null,
      guests: null,
      mirrors: null,
      displays: [],
      waitresses: null,
      kosher: false,
      packageLines,
      totalAmount: products,
      deliveryCost: o.delivery === "משלוח" ? o.shipping : null,
      deliveryOptionId: null,
      mirrorsCost: null,
      displayCost: null,
      waitressCost: null,
      kosherCost: null,
      discount: 0,
      discountIsPercent: false,
      vatMode: "included",
      vatRate: opts.vatRate,
      deposit: o.total,
      paymentStatus: "paid",
      paymentMethodId: lk.cardMethodId,
      // A website order is paid when it arrives, so it starts on the owner's
      // "Paid" stage when there is one, else the default queue.
      productionStatus: opts.stageKey ?? "queue",
      notes,
    },
  };
}
