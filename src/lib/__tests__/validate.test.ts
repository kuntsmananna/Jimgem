import { describe, expect, it } from "vitest";
import {
  isIsoDate,
  parseBatchInput,
  parseSettingsInput,
  passwordProblem,
  readArchive,
  parseExpenseInput,
  parseOrderInput,
  parseOrderPatch,
  parseRowId,
  parseTaskInput,
  parsePlanHours,
  parseIngredientInput,
  parseRecipeInput,
  parseStockInput,
} from "../validate";

/**
 * What the order form actually sends — the shape every check below is
 * measured against, so a rule that would refuse a real save fails here
 * first rather than on the owner's phone.
 */
const ORDER = {
  date: "2026-10-23",
  customer: "Maya Levi",
  clientId: 12,
  customerType: "Wedding",
  location: "Tel Aviv",
  guests: 120,
  mirrors: null,
  displays: [{ optionId: 3, quantity: 2 }],
  waitresses: null,
  kosher: true,
  packageLines: [
    { packageTypeId: "2", quantity: 3, packagePrice: 320, flavors: [{ flavorId: "5", units: 27 }] },
  ],
  totalAmount: 1200,
  deliveryCost: 0,
  deliveryOptionId: null,
  mirrorsCost: null,
  displayCost: 150,
  waitressCost: null,
  kosherCost: 90,
  discount: 10,
  discountIsPercent: true,
  vatMode: "included",
  vatRate: 18,
  deposit: 300,
  paymentStatus: "deposit",
  paymentMethodId: 2,
  productionStatus: "queued",
  notes: "Gate code 1234",
  // Envelope fields the route reads itself — ignored here, not refused.
  mode: "replace",
  expectedUpdatedAt: "2026-10-20T10:00:00.000Z",
};

const errorOf = (result: { ok: boolean; error?: string }) => (result.ok ? null : result.error);

describe("order times", () => {
  it("reads a typed clock time and treats blank or missing as not set", () => {
    const parsed = parseOrderInput({ ...ORDER, eventTime: "9:05", deliveryTime: "" });
    expect(parsed.ok && parsed.value.eventTime).toBe("09:05");
    expect(parsed.ok && parsed.value.deliveryTime).toBeNull();
    const old = parseOrderInput(ORDER); // a form from before times existed
    expect(old.ok && old.value.eventTime).toBeNull();
  });
  it("drops seconds and refuses what is not a time", () => {
    const parsed = parseOrderInput({ ...ORDER, eventTime: "19:30:00" });
    expect(parsed.ok && parsed.value.eventTime).toBe("19:30");
    expect(errorOf(parseOrderInput({ ...ORDER, eventTime: "25:00" }))).toBe("The event time isn't a time.");
    expect(errorOf(parseOrderInput({ ...ORDER, deliveryTime: "noon" }))).toBe("The delivery time isn't a time.");
  });
});

describe("parseOrderInput", () => {
  it("accepts what the form sends, and passes on only the order's own fields", () => {
    const parsed = parseOrderInput(ORDER);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.deliveryCost).toBe(0); // "we deliver, no charge" — not dropped to null
    expect(parsed.value.packageLines[0].flavors[0]).toEqual({ flavorId: "5", units: 27 });
    expect("mode" in parsed.value).toBe(false);
    expect("expectedUpdatedAt" in parsed.value).toBe(false);
  });

  it("reads a numeric string as a number and a blank as not given", () => {
    const parsed = parseOrderInput({ ...ORDER, guests: "80", waitresses: "" });
    expect(parsed.ok && parsed.value.guests).toBe(80);
    expect(parsed.ok && parsed.value.waitresses).toBeNull();
  });

  it("names the field it refuses", () => {
    expect(errorOf(parseOrderInput({ ...ORDER, guests: "abc" }))).toBe("Guests should be a number.");
    expect(errorOf(parseOrderInput({ ...ORDER, deposit: -5 }))).toBe("The deposit can't be below 0.");
    expect(errorOf(parseOrderInput({ ...ORDER, paymentStatus: "maybe" }))).toBe("Payment isn't one of the choices.");
    expect(errorOf(parseOrderInput({ ...ORDER, date: "23/10" }))).toBe("The date should be a date.");
  });

  it("caps a percentage discount at 100 but not a shekel one", () => {
    expect(parseOrderInput({ ...ORDER, discount: 150 }).ok).toBe(false);
    expect(parseOrderInput({ ...ORDER, discount: 150, discountIsPercent: false }).ok).toBe(true);
  });

  it("refuses a package with no size and a flavour off the list", () => {
    const line = ORDER.packageLines[0];
    expect(parseOrderInput({ ...ORDER, packageLines: [{ ...line, packageTypeId: "" }] }).ok).toBe(false);
    expect(
      parseOrderInput({ ...ORDER, packageLines: [{ ...line, flavors: [{ flavorId: "x", units: 1 }] }] }).ok,
    ).toBe(false);
  });

  it("accepts a fractional flavour split, and rounds it for the INTEGER column", () => {
    const line = { ...ORDER.packageLines[0], flavors: [{ flavorId: "5", units: 13.5 }] };
    const parsed = parseOrderInput({ ...ORDER, packageLines: [line] });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.packageLines[0].flavors[0].units).toBe(14);
  });

  it("reads a blank-with-spaces amount as not given, and refuses hex", () => {
    const blank = parseOrderInput({ ...ORDER, deliveryCost: "   " });
    expect(blank.ok && blank.value.deliveryCost).toBe(null);
    expect(parseOrderInput({ ...ORDER, deposit: "0x1F" }).ok).toBe(false);
  });

  it("refuses a blank customer and an id past int4", () => {
    expect(parseOrderInput({ ...ORDER, customer: "  " }).ok).toBe(false);
    expect(parseOrderInput({ ...ORDER, clientId: 3_000_000_000 }).ok).toBe(false);
  });

  it("refuses a body that is not an object, and a note the size of a file", () => {
    expect(parseOrderInput(null).ok).toBe(false);
    expect(parseOrderInput([ORDER]).ok).toBe(false);
    expect(parseOrderInput({ ...ORDER, notes: "x".repeat(6000) }).ok).toBe(false);
  });
});

describe("parseOrderPatch", () => {
  it("keeps only editable fields, typed", () => {
    const parsed = parseOrderPatch({ mode: "patch", guests: "40", paymentStatus: "paid", id: 99, sql: "drop" });
    expect(parsed).toEqual({ ok: true, value: { guests: 40, paymentStatus: "paid" } });
  });

  it("refuses a value its column cannot hold", () => {
    expect(parseOrderPatch({ guests: "lots" }).ok).toBe(false);
    expect(parseOrderPatch({ productionStatus: "" }).ok).toBe(false);
  });
});

describe("parseExpenseInput", () => {
  const EXPENSE = {
    date: "2026-10-01",
    categoryId: 4,
    amount: 250,
    paymentMethodId: null,
    staffId: 1,
    business: "Shufersal",
    note: "Gelatin",
    vatMode: "included",
    vatRate: 18,
    recurring: false,
  };

  it("accepts a refund and a back-catalogue zero", () => {
    expect(parseExpenseInput({ ...EXPENSE, amount: -80 }).ok).toBe(true);
    expect(parseExpenseInput({ ...EXPENSE, amount: 0 }).ok).toBe(true);
  });

  it("refuses an expense with no category", () => {
    expect(errorOf(parseExpenseInput({ ...EXPENSE, categoryId: null }))).toBe("An expense needs a category.");
  });
});

describe("parseTaskInput", () => {
  it("refuses a blank task", () => {
    expect(errorOf(parseTaskInput({ title: "   ", staffId: null, done: false }))).toBe(
      "A task needs something to say.",
    );
  });
});

describe("parseRowId and isIsoDate", () => {
  it("reads only a positive whole id", () => {
    expect(parseRowId("42")).toBe(42);
    for (const bad of ["0", "-1", "4.2", "abc", "", "99999999999"]) expect(parseRowId(bad)).toBeNull();
  });

  it("refuses a day the calendar does not have", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
  });
});

describe("ingredients, recipes and stock", () => {
  it("reads an ingredient the way the pane sends it", () => {
    const parsed = parseIngredientInput({ name: " Vodka ", unit: "ml", packSize: "700", packPrice: "" });
    expect(parsed).toEqual({ ok: true, value: { name: "Vodka", unit: "ml", packSize: 700, packPrice: 0 } });
    expect(parseIngredientInput({ name: "Vodka", unit: "litre", packSize: 1 }).ok).toBe(false);
    expect(parseIngredientInput({ name: "Vodka", unit: "ml", packSize: 0 }).ok).toBe(false);
  });

  it("refuses a recipe that lists an ingredient twice", () => {
    expect(parseRecipeInput({ batchUnits: 30, items: [{ ingredientId: 1, amount: 300 }] }).ok).toBe(true);
    const twice = parseRecipeInput({ batchUnits: 30, items: [{ ingredientId: 1, amount: 1 }, { ingredientId: 1, amount: 2 }] });
    expect(twice.ok).toBe(false);
    expect(parseRecipeInput({ batchUnits: 0, items: [] }).ok).toBe(false);
  });

  it("takes a blank count as not counted, and refuses a negative one", () => {
    expect(parseStockInput({ onHand: "" })).toEqual({ ok: true, value: { onHand: null } });
    expect(parseStockInput({ onHand: "2.5" })).toEqual({ ok: true, value: { onHand: 2.5 } });
    expect(parseStockInput({ onHand: -1 }).ok).toBe(false);
  });
});

describe("parsePlanHours", () => {
  it("takes hours as a number or a typed string, and blank as clearing the day", () => {
    expect(parsePlanHours({ hours: 9.5 })).toEqual({ ok: true, value: { hours: 9.5 } });
    expect(parsePlanHours({ hours: "2" })).toEqual({ ok: true, value: { hours: 2 } });
    expect(parsePlanHours({ hours: null })).toEqual({ ok: true, value: { hours: null } });
    expect(parsePlanHours({ hours: "" })).toEqual({ ok: true, value: { hours: null } });
  });

  it("refuses no hours, a negative figure and more than a day", () => {
    expect(parsePlanHours({ hours: 0 }).ok).toBe(false);
    expect(parsePlanHours({ hours: -1 }).ok).toBe(false);
    expect(parsePlanHours({ hours: 25 }).ok).toBe(false);
  });
});

describe("parseBatchInput", () => {
  it("refuses an action off the list rather than deleting", () => {
    expect(parseBatchInput({ action: "delet", ids: [1] }).ok).toBe(false);
    expect(parseBatchInput({ ids: [1] }).ok).toBe(false);
  });

  it("refuses ids that are not row ids, and a payment status off the list", () => {
    expect(parseBatchInput({ action: "delete", ids: [1.5] }).ok).toBe(false);
    expect(parseBatchInput({ action: "delete", ids: [3e9] }).ok).toBe(false);
    expect(parseBatchInput({ action: "paymentStatus", ids: [1], status: "bogus" }).ok).toBe(false);
    expect(parseBatchInput({ action: "delete", ids: [1, "2"] })).toEqual({ ok: true, value: { action: "delete", ids: [1, 2] } });
  });
});

describe("parseSettingsInput", () => {
  it("refuses a package of no units, a NaN price and a blank name", () => {
    expect(parseSettingsInput("package-types", { name: "Box", unitsPerPackage: 0 })?.ok).toBe(false);
    expect(parseSettingsInput("displays", { name: "Mirror", price: "abc" })?.ok).toBe(false);
    expect(parseSettingsInput("payment-methods", { name: "  " })?.ok).toBe(false);
    expect(parseSettingsInput("presets", { name: "Mix", packageTypeId: "2", price: "", flavors: [{ flavorId: "3", share: "50" }] })).toEqual({
      ok: true,
      value: { resource: "presets", value: { name: "Mix", packageTypeId: 2, price: null, flavors: [{ flavorId: 3, share: 50 }] } },
    });
    expect(parseSettingsInput("nope", {})).toBe(null);
  });

  it("reads archive strictly", () => {
    expect(readArchive({ archive: "false" })).toBe(null);
    expect(readArchive({ archive: true })).toBe(true);
  });
});

describe("passwordProblem", () => {
  it("refuses what bcrypt would silently cut or could not hash", () => {
    expect(passwordProblem("x".repeat(73))).not.toBe(null);
    expect(passwordProblem({})).not.toBe(null);
    expect(passwordProblem("long enough")).toBe(null);
  });
});
