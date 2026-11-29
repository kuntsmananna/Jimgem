import { describe, expect, it } from "vitest";
import { looseMatch } from "../paymentLinks";
import type { SumitPayment } from "../sumit";

const link = (id: number, amount: string, created = "2026-11-28T19:50:00Z") =>
  ({ id, token: `t${id}`, amount, created_at: new Date(created) }) as unknown as Parameters<typeof looseMatch>[1];

const pay = (id: number, amount: number, extra: Partial<SumitPayment> = {}): SumitPayment => ({
  ID: id,
  CustomerID: 1,
  Date: "2026-11-28T21:52:00",
  ValidPayment: true,
  Status: null,
  StatusDescription: null,
  Amount: amount,
  ExternalIdentifier: null,
  DocumentID: 0,
  ...extra,
});

describe("looseMatch — the nightly check's fallback", () => {
  it("takes the one unclaimed, token-less payment of the amount for the one open link", () => {
    const row = link(7, "1.00");
    expect(looseMatch([pay(100, 1), pay(101, 1)], row, [row], new Set([101]))?.ID).toBe(100);
  });

  it("refuses when two payments could be it", () => {
    const row = link(7, "1.00");
    expect(looseMatch([pay(100, 1), pay(101, 1)], row, [row], new Set())).toBeUndefined();
  });

  it("refuses when two open links share the amount", () => {
    const a = link(7, "1.00");
    const b = link(8, "1.00");
    expect(looseMatch([pay(100, 1)], a, [a, b], new Set())).toBeUndefined();
  });

  it("never takes a payment that carries another link's token, or the wrong amount", () => {
    const row = link(7, "1.00");
    expect(looseMatch([pay(100, 1, { ExternalIdentifier: "other" }), pay(101, 2)], row, [row], new Set())).toBeUndefined();
  });

  it("ignores a payment from well before the link was made", () => {
    const row = link(7, "1.00");
    expect(looseMatch([pay(100, 1, { Date: "2026-11-20T10:00:00" })], row, [row], new Set())).toBeUndefined();
  });
});
