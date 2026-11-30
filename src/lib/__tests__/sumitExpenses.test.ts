import { describe, expect, it } from "vitest";
import { expenseFromDocument } from "@/lib/sumitExpenses";

const doc = {
  documentId: 1, documentNumber: 4412, type: "ExpenseInvoice", date: "2026-11-20",
  supplier: " ספק בע\"מ ", externalReference: "A-77", value: 118,
};

describe("expenseFromDocument", () => {
  it("books the gross amount with VAT inside after registration", () => {
    const e = expenseFromDocument(doc, 18);
    expect(e.amount).toBe(118);
    expect(e.vatMode).toBe("included");
    expect(e.vatRate).toBe(18);
    expect(e.business).toBe('ספק בע"מ');
    expect(e.note).toContain("4412");
    expect(e.note).toContain("A-77");
  });
  it("treats a cost from before registration as exempt", () => {
    const e = expenseFromDocument({ ...doc, date: "2026-05-01" }, 18);
    expect(e.vatMode).toBe("exempt");
    expect(e.vatRate).toBe(0);
  });
  it("copes with a missing supplier and number", () => {
    const e = expenseFromDocument({ ...doc, supplier: null, documentNumber: null, externalReference: null }, 18);
    expect(e.business).toBe("");
    expect(e.note).toBe("SUMIT ExpenseInvoice");
  });
});
