import { getDb, isMissingColumn } from "./db";
import { VAT_REGISTERED_FROM } from "./orderTypes";

/**
 * SUMIT supplier documents → the Expenses ledger.
 *
 * Runs after every SUMIT sync (the nightly one, and the button in Settings)
 * and books each expense document it has mirrored as an ordinary, editable
 * expense — amount, supplier, date, a note naming the document. It reads
 * `sumit_documents`, our own copy, so it costs no SUMIT call.
 *
 * **Opt-in, and only from a date.** `SUMIT_EXPENSE_IMPORT_FROM` (YYYY-MM-DD)
 * must be set, and only documents dated on or after it are booked. Without
 * it nothing is imported: expenses already typed in by hand, or brought from
 * the Sheet, would otherwise be booked a second time, and a ledger that
 * counts a cost twice still adds up and is quietly wrong.
 *
 * Rules, each there for a reason:
 *  - One expense per document (`expenses.sumit_document_id`, unique even for
 *    deleted rows), so a nightly run never books one twice and deleting an
 *    imported expense means "not this one".
 *  - Drafts are left out: not issued yet.
 *  - Credit documents are left out and counted, because a negative expense
 *    would need the reports taught what it means. They are said in the
 *    result so they can be entered by hand.
 *  - The category is "SUMIT", made on first use: SUMIT's documents carry no
 *    category of ours, and guessing one would file costs under the wrong
 *    heading. It is a normal category to retype on the rows, or rename.
 *  - VAT: the amount is gross. Before registration the cost is exempt, from
 *    then on VAT is inside at the current rate — `getdetails` would give the
 *    real split, at one metered call per document.
 */

export const SUMIT_CATEGORY = "SUMIT";

export interface SumitExpenseCandidate {
  documentId: number;
  documentNumber: number | null;
  type: string;
  date: string;
  supplier: string | null;
  externalReference: string | null;
  value: number;
}

/** What one document becomes as an expense row. Pure, so it can be tested. */
export function expenseFromDocument(doc: SumitExpenseCandidate, vatRate: number) {
  const exempt = doc.date < VAT_REGISTERED_FROM;
  const number = doc.documentNumber ? ` ${doc.documentNumber}` : "";
  const reference = doc.externalReference ? ` · חשבונית ספק ${doc.externalReference}` : "";
  return {
    date: doc.date,
    amount: Math.round(doc.value * 100) / 100,
    business: (doc.supplier ?? "").trim(),
    note: `SUMIT ${doc.type}${number}${reference}`,
    vatMode: exempt ? ("exempt" as const) : ("included" as const),
    vatRate: exempt ? 0 : vatRate,
  };
}

export interface SumitExpenseImport {
  enabled: boolean;
  imported: number;
  /** Credit documents, which are not imported. */
  creditsSkipped: number;
  from: string | null;
  error?: string;
}

export async function importSumitExpenses(): Promise<SumitExpenseImport> {
  const from = process.env.SUMIT_EXPENSE_IMPORT_FROM?.trim() ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return { enabled: false, imported: 0, creditsSkipped: 0, from: null };

  const db = getDb();
  try {
    const { rows } = await db.query<{
      document_id: string;
      document_number: string | null;
      type: string;
      date: string;
      customer_name: string | null;
      external_reference: string | null;
      value: string | null;
    }>(
      `SELECT d.document_id, d.document_number, d.type, d.date::text AS date, d.customer_name,
              d.external_reference, d.value
         FROM sumit_documents d
        WHERE d.bucket = 'expense' AND NOT coalesce(d.is_draft, false)
          AND d.date >= $1 AND coalesce(d.value, 0) <> 0
          AND NOT EXISTS (SELECT 1 FROM expenses e WHERE e.sumit_document_id = d.document_id)
        ORDER BY d.date, d.document_id`,
      [from],
    );
    const credits = rows.filter((r) => r.type.startsWith("Credit")).length;
    const todo = rows.filter((r) => !r.type.startsWith("Credit"));
    if (todo.length === 0) return { enabled: true, imported: 0, creditsSkipped: credits, from };

    const vat = await db.query<{ amount: string }>("SELECT amount FROM prices WHERE key = 'vat_rate'");
    const vatRate = Number(vat.rows[0]?.amount ?? 18);

    let category = (
      await db.query<{ id: number }>(
        "SELECT id FROM expense_categories WHERE name = $1 ORDER BY (archived_at IS NULL) DESC, id LIMIT 1",
        [SUMIT_CATEGORY],
      )
    ).rows[0]?.id;
    if (category === undefined) {
      category = (
        await db.query<{ id: number }>("INSERT INTO expense_categories (name) VALUES ($1) RETURNING id", [
          SUMIT_CATEGORY,
        ])
      ).rows[0].id;
    }

    let imported = 0;
    for (const row of todo) {
      const e = expenseFromDocument(
        {
          documentId: Number(row.document_id),
          documentNumber: row.document_number ? Number(row.document_number) : null,
          type: row.type,
          date: row.date,
          supplier: row.customer_name,
          externalReference: row.external_reference,
          value: Math.abs(Number(row.value)),
        },
        vatRate,
      );
      const result = await db.query<{ id: number }>(
        `INSERT INTO expenses (date, category_id, amount, business, note, vat_mode, vat_rate, sumit_document_id, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'SUMIT')
         ON CONFLICT (sumit_document_id) WHERE sumit_document_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [e.date, category, e.amount, e.business, e.note, e.vatMode, e.vatRate, row.document_id],
      );
      imported += result.rows.length;
    }
    return { enabled: true, imported, creditsSkipped: credits, from };
  } catch (error) {
    // Before migration 043 there is no column to dedupe on: say so rather than book anything.
    if (isMissingColumn(error, "sumit_document_id")) {
      return { enabled: true, imported: 0, creditsSkipped: 0, from, error: "Run scripts/migrate-043-sumit-expenses.sql first." };
    }
    throw error;
  }
}
