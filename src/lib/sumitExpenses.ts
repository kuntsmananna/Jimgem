import { getDb, isMissingColumn } from "./db";
import { VAT_REGISTERED_FROM } from "./orderTypes";
import { createExpenseCategory, getExpenseCategories, getPrices } from "./settings";
import { isIsoDate } from "./validate";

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
  imported: number;
  /** Credit documents, which are not imported. */
  creditsSkipped: number;
  /** The opt-in date, or null while the import is switched off. */
  from: string | null;
  error?: string;
}

interface DocumentRow {
  document_id: string;
  document_number: string | null;
  type: string;
  date: string;
  customer_name: string | null;
  external_reference: string | null;
  value: string | null;
}

/** The "SUMIT" category: a live one if there is one, else an archived one, else a new one. */
async function sumitCategoryId(): Promise<number> {
  const all = (await getExpenseCategories(true)).filter((c) => c.name === SUMIT_CATEGORY);
  return (all.find((c) => !c.archivedAt) ?? all[0] ?? (await createExpenseCategory(SUMIT_CATEGORY))).id;
}

const BATCH = 200;

/** Never throws: a problem comes back as `error`, so a sync is not lost to it. */
export async function importSumitExpenses(): Promise<SumitExpenseImport> {
  const from = process.env.SUMIT_EXPENSE_IMPORT_FROM?.trim() ?? "";
  if (!isIsoDate(from)) return { imported: 0, creditsSkipped: 0, from: null };

  try {
    const { rows } = await getDb().query<DocumentRow>(
      `SELECT d.document_id, d.document_number, d.type, d.date::text AS date, d.customer_name,
              d.external_reference, d.value
         FROM sumit_documents d
        WHERE d.bucket = 'expense' AND NOT coalesce(d.is_draft, false)
          AND d.date >= $1 AND coalesce(d.value, 0) <> 0
          AND NOT EXISTS (SELECT 1 FROM expenses e WHERE e.sumit_document_id = d.document_id)
        ORDER BY d.date, d.document_id`,
      [from],
    );
    const todo = rows.filter((r) => !r.type.startsWith("Credit"));
    const creditsSkipped = rows.length - todo.length;
    if (todo.length === 0) return { imported: 0, creditsSkipped, from };

    const [{ vat_rate: vatRate }, category] = await Promise.all([getPrices(), sumitCategoryId()]);
    const expenses = todo.map((row) => ({
      doc: row.document_id,
      ...expenseFromDocument(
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
      ),
    }));

    // A statement per chunk, not per document: the HTTP driver pays a round trip for each.
    let imported = 0;
    for (let at = 0; at < expenses.length; at += BATCH) {
      const chunk = expenses.slice(at, at + BATCH);
      const result = await getDb().query<{ id: number }>(
        `INSERT INTO expenses (date, category_id, amount, business, note, vat_mode, vat_rate, sumit_document_id, updated_by)
         SELECT t.date, $1, t.amount, t.business, t.note, t.vat_mode, t.vat_rate, t.doc, 'SUMIT'
           FROM unnest($2::date[], $3::numeric[], $4::text[], $5::text[], $6::text[], $7::numeric[], $8::bigint[])
                AS t(date, amount, business, note, vat_mode, vat_rate, doc)
         ON CONFLICT (sumit_document_id) WHERE sumit_document_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [
          category,
          chunk.map((e) => e.date),
          chunk.map((e) => e.amount),
          chunk.map((e) => e.business),
          chunk.map((e) => e.note),
          chunk.map((e) => e.vatMode),
          chunk.map((e) => e.vatRate),
          chunk.map((e) => e.doc),
        ],
      );
      imported += result.rows.length;
    }
    return { imported, creditsSkipped, from };
  } catch (error) {
    // Before migration 043 there is no column to dedupe on: say so rather than book anything.
    const message = isMissingColumn(error, "sumit_document_id")
      ? "Run scripts/migrate-043-sumit-expenses.sql first."
      : error instanceof Error ? error.message : "Expense import failed.";
    return { imported: 0, creditsSkipped: 0, from, error: message };
  }
}
