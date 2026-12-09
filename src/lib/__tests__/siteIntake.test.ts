import { describe, expect, it } from "vitest";
import { buildOrderInput, parseSiteOrder, unitsFromShares } from "@/lib/siteIntake";

const base = {
  orderId: "GEMS-AB12", paymentId: "777", first: "דנה", last: "כהן", phone: "0521234567",
  email: "d@x.co", delivery: "משלוח", pickup: "", street: "רפידים 8", city: "תל אביב",
  date: "2026-12-10", notes: "", coupon: "", total: 240, shipping: 60,
  items: [{ id: "mix-12", flavor: "", name: "12 GEMS Mix Box", qty: 1, price: 180 }],
};
const lk = {
  packageTypeByUnits: new Map([[12, 3]]),
  presets: new Map([["12 mix", [{ flavorId: 1, share: 50 }, { flavorId: 2, share: 50 }]]]),
  cardMethodId: 5, clientId: 9,
};

describe("site intake", () => {
  it("rejects malformed orders", () => {
    expect(typeof parseSiteOrder({})).toBe("string");
    expect(typeof parseSiteOrder({ ...base, items: [] })).toBe("string");
    expect(typeof parseSiteOrder({ ...base, delivery: "מחוץ" })).toBe("string");
    expect(typeof parseSiteOrder({ ...base, date: "2026-02-30" })).toBe("string");
  });
  it("splits units without losing a cube", () => {
    const u = unitsFromShares([{ flavorId: 1, share: 33 }, { flavorId: 2, share: 33 }, { flavorId: 3, share: 33 }], 30);
    expect(u.reduce((s, x) => s + x.units, 0)).toBe(30);
  });
  it("builds a paid order with delivery split out", () => {
    const parsed = parseSiteOrder(base);
    if (typeof parsed === "string") throw new Error(parsed);
    const r = buildOrderInput(parsed, lk, { vatRate: 18, orderType: "אתר" });
    if ("error" in r) throw new Error(r.error);
    expect(r.input.totalAmount).toBe(180);
    expect(r.input.deliveryCost).toBe(60);
    expect(r.input.deposit).toBe(240);
    expect(r.input.paymentStatus).toBe("paid");
    expect(r.input.packageLines[0].flavors).toEqual([{ flavorId: "1", units: 6 }, { flavorId: "2", units: 6 }]);
    expect(r.input.notes).toContain("GEMS-AB12");
  });
  it("flags unknown products instead of dropping them", () => {
    const parsed = parseSiteOrder({ ...base, items: [{ id: "tray-mirror", flavor: "", name: "מגש מראה", qty: 1, price: 60 }] });
    if (typeof parsed === "string") throw new Error(parsed);
    const r = buildOrderInput(parsed, lk, { vatRate: 18, orderType: "אתר" });
    if ("error" in r) throw new Error(r.error);
    expect(r.unmapped).toHaveLength(1);
    expect(r.input.notes).toContain("לבדיקה");
  });
  it("fills a single-flavour box from the flavour's own preset", () => {
    const parsed = parseSiteOrder({ ...base, items: [{ id: "single-9", flavor: "jasmine", name: "9 GEMS מארז טעם אחד – ג׳סמין", qty: 2, price: 120 }], total: 300 });
    if (typeof parsed === "string") throw new Error(parsed);
    const lk9 = { packageTypeByUnits: new Map([[9, 4]]), presets: new Map([["9 jasmine", [{ flavorId: 7, share: 100 }]]]), cardMethodId: 5, clientId: 9 };
    const r = buildOrderInput(parsed, lk9, { vatRate: 18, orderType: "אתר" });
    if ("error" in r) throw new Error(r.error);
    expect(r.input.packageLines[0].flavors).toEqual([{ flavorId: "7", units: 18 }]);
    expect(r.unmapped).toHaveLength(0);
  });
  it("flags a flavour that has no preset yet", () => {
    const parsed = parseSiteOrder({ ...base, items: [{ id: "single-9", flavor: "arak", name: "9 GEMS מארז טעם אחד – ערק לימונים", qty: 1, price: 120 }], total: 180 });
    if (typeof parsed === "string") throw new Error(parsed);
    const lk9 = { packageTypeByUnits: new Map([[9, 4]]), presets: new Map(), cardMethodId: 5, clientId: 9 };
    const r = buildOrderInput(parsed, lk9, { vatRate: 18, orderType: "אתר" });
    if ("error" in r) throw new Error(r.error);
    expect(r.unmapped).toHaveLength(1);
    expect(r.input.notes).toContain("ערק לימונים");
  });
  const single = (flavor: string | undefined, id = "single-9") => {
    const parsed = parseSiteOrder({ ...base, items: [{ id, ...(flavor === undefined ? {} : { flavor }), name: "9 GEMS מארז טעם אחד", qty: 1, price: 120 }], total: 180 });
    if (typeof parsed === "string") throw new Error(parsed);
    const lk9 = { packageTypeByUnits: new Map([[9, 4]]), presets: new Map([["9 jasmine", [{ flavorId: 7, share: 100 }]]]), cardMethodId: 5, clientId: 9 };
    const r = buildOrderInput(parsed, lk9, { vatRate: 18, orderType: "אתר" });
    if ("error" in r) throw new Error(r.error);
    return r;
  };
  it("flags a single-flavour box that arrives with no flavour", () => {
    for (const f of [undefined, "", "  "]) {
      const r = single(f);
      expect(r.unmapped).toHaveLength(1);
      expect(r.input.notes).toContain("no flavour given");
    }
  });
  it("does not crash on a flavour key that is an inherited property name", () => {
    for (const f of ["constructor", "tostring", "__proto__", "hasownproperty"]) {
      const r = single(f);
      expect(r.unmapped).toHaveLength(1);
      expect(r.input.packageLines[0].flavors).toEqual([]);
    }
  });
  it("does not crash on a product id that is an inherited property name", () => {
    const r = single("jasmine", "constructor");
    expect(r.unmapped).toHaveLength(1);
  });
  it("accepts a flavour key in any case and with spaces", () => {
    const r = single(" Jasmine ");
    expect(r.unmapped).toHaveLength(0);
    expect(r.input.packageLines[0].flavors).toEqual([{ flavorId: "7", units: 9 }]);
  });
  it("flags an unknown flavour and a flavour whose recipe is missing from the app", () => {
    expect(single("nope").unmapped).toHaveLength(1);
    const parsed = parseSiteOrder({ ...base, items: [{ id: "single-9", flavor: "gt", name: "9 GEMS מארז טעם אחד", qty: 1, price: 120 }], total: 180 });
    if (typeof parsed === "string") throw new Error(parsed);
    const r = buildOrderInput(parsed, { packageTypeByUnits: new Map([[9, 4]]), presets: new Map(), cardMethodId: 5, clientId: 9 }, { vatRate: 18, orderType: "אתר" });
    if ("error" in r) throw new Error(r.error);
    expect(r.unmapped[0]).toContain('no recipe "9 Gin & Tonic"');
  });
});
