import { describe, expect, it } from "vitest";
import { israelTodayIso, shiftIsoDay } from "../israelTime";
import { expenseVat, orderWeekday, vatOn } from "../orderTypes";

describe("israelTodayIso", () => {
  it("is Israel's day, not UTC's, late at night", () => {
    // 23:30 UTC on 3 Dec is 01:30 on 4 Dec in Israel (UTC+2 in winter).
    expect(israelTodayIso(new Date("2026-12-03T23:30:00Z"))).toBe("2026-12-04");
    expect(israelTodayIso(new Date("2026-12-03T12:00:00Z"))).toBe("2026-12-03");
  });
});

describe("shiftIsoDay", () => {
  it("crosses months and years", () => {
    expect(shiftIsoDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftIsoDay("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("expenseVat", () => {
  it("keeps the agorot an order's whole-shekel rounding drops", () => {
    expect(vatOn(12.5, "included", 18).net).toBe(11);
    expect(expenseVat(12.5, "included", 18).net).toBe(10.59);
  });

  it("puts VAT on top for an amount written before it", () => {
    expect(expenseVat(100, "added", 18)).toEqual({ net: 100, vat: 18, gross: 118 });
  });

  it("leaves an exempt amount alone", () => {
    expect(expenseVat(99.99, "exempt", 18)).toEqual({ net: 99.99, vat: 0, gross: 99.99 });
  });
});

describe("orderWeekday", () => {
  it("names the stored day whatever zone the code runs in", () => {
    expect(orderWeekday("2026-12-03")).toBe("Thu");
  });
});
