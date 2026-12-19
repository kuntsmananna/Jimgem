/**
 * SUMIT (formerly OfficeGuy) REST client — the only module that reads the
 * SUMIT credentials, the same rule googleSheets.ts follows for the Google
 * service account. Nothing else should touch SUMIT_COMPANY_ID /
 * SUMIT_API_KEY, and neither may ever carry a NEXT_PUBLIC_ prefix.
 *
 * Every SUMIT call is a POST whose *body* carries the credentials — there
 * is no header auth and no GET, so `sumitPost` is the whole protocol.
 *
 * Mostly read-only: documents are pulled out of SUMIT (see sumitSync.ts).
 * The one write is a payment link (v0.99, `beginPaymentRedirect`), which
 * asks SUMIT for a hosted payment page — SUMIT issues the receipt itself
 * once the customer pays.
 */

import { assertWithinSumitBudget, flushSumitCalls, recordSumitCall } from "./sumitBudget";

const API_BASE = "https://api.sumit.co.il";

/** Paging maxes out at 1000 per page (Core_Typed.Paging). */
const PAGE_SIZE = 1000;

/** Guard against an unbounded loop if HasNextPage ever lies. */
const MAX_PAGES = 200;

interface SumitCredentials {
  CompanyID: number;
  APIKey: string;
}

/**
 * A failure SUMIT reported, or the call to it failed in a way worth
 * saying in words: what the admin screens pass on (Billing not switched
 * on, the budget spent, a timeout). Anything that is not one of these is
 * our own fault and is logged, not shown — see `publicError.ts`.
 */
export class SumitError extends Error {}

function credentials(): SumitCredentials {
  const companyId = process.env.SUMIT_COMPANY_ID;
  const apiKey = process.env.SUMIT_API_KEY;
  if (!companyId || !apiKey) {
    throw new SumitError("SUMIT_COMPANY_ID and SUMIT_API_KEY are not set. See .env.local.example.");
  }
  const id = Number(companyId);
  if (!Number.isFinite(id)) {
    throw new SumitError(`SUMIT_COMPANY_ID must be numeric, got "${companyId}".`);
  }
  return { CompanyID: id, APIKey: apiKey };
}

interface SumitEnvelope<T> {
  Status: string | number;
  UserErrorMessage: string | null;
  TechnicalErrorDetails: string | null;
  Data: T | null;
}

/**
 * One SUMIT call. The envelope reports failure in its body with an HTTP
 * 200, so the Status check — not `res.ok` — is what catches a bad key or a
 * rejected request. Status serializes as either "Success" or 0 depending
 * on the endpoint, hence the two-way comparison.
 */
/** How long a SUMIT call may take before it is given up on. */
const SUMIT_TIMEOUT_MS = 20_000;

export async function sumitPost<T>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  /*
   * Every call is metered — 250 a month, then ₪0.09 each — so the budget
   * is checked here rather than at each call site. One gate means a new
   * caller cannot forget it, and a failed call still counts: SUMIT meters
   * those too, which is why the recording below runs on both paths.
   */
  await assertWithinSumitBudget();
  const endpoint = path.replace(/^\/|\/$/g, "");

  // A connection that never opened never reached SUMIT, so nothing was
  // metered and nothing is recorded — it simply throws. A request that
  // timed out *did* reach it, and may well have been metered (v0.107):
  // that is recorded, so the budget errs towards counting it.
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ...body, Credentials: credentials() }),
      signal: AbortSignal.timeout(SUMIT_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      recordSumitCall(endpoint, false, "timed out");
      await flushSumitCalls();
      throw new SumitError(`SUMIT ${path} did not answer within ${SUMIT_TIMEOUT_MS / 1000} seconds.`);
    }
    throw error;
  }

  if (!response.ok) {
    const message = `SUMIT ${path} returned HTTP ${response.status} ${response.statusText}`;
    recordSumitCall(endpoint, false, message);
    // Flushed before throwing: a failure often ends the whole run, so
    // there may be nothing left to wait for the record of the call that
    // caused it — and a failed call is metered like any other.
    await flushSumitCalls();
    throw new SumitError(message);
  }

  let envelope: SumitEnvelope<T>;
  try {
    envelope = (await response.json()) as SumitEnvelope<T>;
  } catch {
    // Answered, so metered, but not with JSON — recorded like any failure.
    recordSumitCall(endpoint, false, "answer was not JSON");
    await flushSumitCalls();
    throw new SumitError(`SUMIT ${path} answered with something that is not JSON.`);
  }
  const status = String(envelope.Status);
  if (status !== "Success" && status !== "0") {
    const detail = envelope.UserErrorMessage ?? envelope.TechnicalErrorDetails ?? "no detail given";
    recordSumitCall(endpoint, false, detail);
    await flushSumitCalls();
    throw new SumitError(`SUMIT ${path} failed (${status}): ${detail}`);
  }

  // Counted now, written to the log in the background — see
  // `recordSumitCall`. The gate reads the count, not the table, so
  // nothing here waits on a round trip it does not need.
  recordSumitCall(endpoint, true);
  return envelope.Data as T;
}

/**
 * Document types, in the enum's own order — the index *is* the numeric
 * value, so this doubles as the number → name lookup. SUMIT returns the
 * name in JSON, but the API accepts either, and older responses have been
 * seen carrying the number.
 */
export const DOCUMENT_TYPES = [
  "Invoice",
  "InvoiceAndReceipt",
  "Receipt",
  "ProformaInvoice",
  "DonationReceipt",
  "CreditInvoice",
  "CreditInvoiceAndReceipt",
  "CreditReceipt",
  "Order",
  "DeliveryNote",
  "GoodsReturnNote",
  "PurchasingOrder",
  "PriceQuotation",
  "PaymentRequest",
  "CreditDonationReceipt",
  "ExpenseInvoiceReceipt",
  "ExpenseInvoice",
  "ExpenseReceipt",
  "ExpenseRequest",
  "CreditExpenseInvoiceReceipt",
  "CreditExpenseInvoice",
  "CreditExpenseReceipt",
  "SupplierPayment",
] as const;

export type SumitDocumentType = (typeof DOCUMENT_TYPES)[number];

export function documentTypeName(type: string | number | null): string {
  if (type === null) return "Unknown";
  if (typeof type === "number") return DOCUMENT_TYPES[type] ?? `Unknown(${type})`;
  const numeric = Number(type);
  if (Number.isInteger(numeric) && type.trim() !== "") {
    return DOCUMENT_TYPES[numeric] ?? `Unknown(${type})`;
  }
  // The OpenAPI doc renders enums as "Invoice (0)"; tolerate that shape too.
  return type.replace(/\s*\(\d+\)$/, "");
}

/**
 * What a document type *means*, which is not the same as whether it
 * carries a number. Summing every non-expense document double-counts:
 * a Receipt is the payment of an Invoice already counted, and a
 * DeliveryNote or PaymentRequest is not money at all.
 *
 *   revenue     what was actually billed — the only bucket to sum as income
 *   collection  money arriving against revenue already billed
 *   quote       asked for, not agreed
 *   logistics   goods moving, no money
 *   expense     the supplier side
 */
export type DocumentBucket = "revenue" | "collection" | "quote" | "logistics" | "expense";

const BUCKETS: Record<string, DocumentBucket> = {
  Invoice: "revenue",
  InvoiceAndReceipt: "revenue",
  CreditInvoice: "revenue",
  CreditInvoiceAndReceipt: "revenue",
  DonationReceipt: "revenue",
  CreditDonationReceipt: "revenue",
  Receipt: "collection",
  CreditReceipt: "collection",
  PaymentRequest: "collection",
  ProformaInvoice: "quote",
  PriceQuotation: "quote",
  Order: "logistics",
  DeliveryNote: "logistics",
  GoodsReturnNote: "logistics",
  PurchasingOrder: "logistics",
};

export function documentBucket(type: string | number | null): DocumentBucket {
  return BUCKETS[documentTypeName(type)] ?? "expense";
}

/** The supplier side of the ledger: every Expense* type plus SupplierPayment. */
export function isExpenseDocument(type: string | number | null): boolean {
  return documentBucket(type) === "expense";
}

/**
 * The supplier-side types documents/list will actually accept.
 * SupplierPayment is in the enum but the endpoint rejects it outright
 * ("Document type not supported"), and one bad entry fails the whole
 * query rather than being ignored.
 */
export const EXPENSE_DOCUMENT_TYPES = DOCUMENT_TYPES.filter((type) => type.includes("Expense"));

/** A credit note reverses the document it credits, so its value is negative to us. */
export function isCreditDocument(type: string | number | null): boolean {
  return documentTypeName(type).startsWith("Credit");
}

/** One row of /accounting/documents/list/ (Accounting_Typed_ListDocumentsDocument). */
export interface SumitDocument {
  DocumentID: number;
  DocumentNumber: number | null;
  Type: string | number;
  Date: string | null;
  DueDate: string | null;
  CustomerID: number;
  CustomerName: string | null;
  Description: string | null;
  /** Expense invoice number, for supplier-side documents. */
  ExternalReference: string | null;
  DocumentValue: number | null;
  /** Value in ILS, whatever the document's own currency. */
  CompanyValue: number | null;
  IsClosed: boolean | null;
  IsDraft: boolean | null;
  DocumentDownloadURL: string | null;
  /** What a "send the client a pay link" button would hand out. */
  DocumentPaymentURL: string | null;
  AssignmentNumber: string | null;
}

interface ListDocumentsResponse {
  Documents: SumitDocument[] | null;
  HasNextPage: boolean;
}

function isoDate(value: Date | string): string {
  return typeof value === "string" ? value : value.toISOString().slice(0, 10);
}

/**
 * Every document in a date window, paged out in full.
 *
 * Note what the endpoint can *not* do: there is no customer filter and no
 * "modified since". A document belongs to a customer only by the
 * CustomerID on the row, so per-client views are built by pulling a window
 * and bucketing locally, and sync is by date window plus upsert on
 * DocumentID.
 */
export async function listDocuments(
  options: {
    /** Omit both dates to ask without a date filter — a document with no
     * date of its own is excluded by a range, however wide. */
    dateFrom?: Date | string;
    dateTo?: Date | string;
    types?: readonly SumitDocumentType[];
    includeDrafts?: boolean;
  },
): Promise<SumitDocument[]> {
  const documents: SumitDocument[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await sumitPost<ListDocumentsResponse>("/accounting/documents/list/", {
      DateFrom: options.dateFrom ? isoDate(options.dateFrom) : null,
      DateTo: options.dateTo ? isoDate(options.dateTo) : null,
      DocumentTypes: options.types ?? null,
      IncludeDrafts: options.includeDrafts ?? false,
      Paging: { StartIndex: page * PAGE_SIZE, PageSize: PAGE_SIZE },
    });
    documents.push(...(data.Documents ?? []));
    if (!data.HasNextPage) break;
  }
  return documents;
}

export interface SumitFolder {
  ID: number;
  Name: string | null;
}

export async function listFolders(): Promise<SumitFolder[]> {
  const data = await sumitPost<{ Folders: SumitFolder[] | null }>("/crm/schema/listfolders/", {});
  return data.Folders ?? [];
}

export interface SumitEntity {
  ID: number | null;
  Folder: string | null;
  Properties: Record<string, unknown> | null;
}

/**
 * CRM entities in a folder. This is the only way to read a customer list —
 * /accounting/customers/ has create and update but no list or search, so
 * the customers folder is where a roster (with phone and email) comes from.
 */
export async function listEntities(folder: string, loadProperties = true): Promise<SumitEntity[]> {
  const entities: SumitEntity[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await sumitPost<{ Entities: SumitEntity[] | null; HasNextPage: boolean }>(
      "/crm/data/listentities/",
      {
        Folder: folder,
        LoadProperties: loadProperties,
        Paging: { StartIndex: page * PAGE_SIZE, PageSize: PAGE_SIZE },
      },
    );
    entities.push(...(data.Entities ?? []));
    if (!data.HasNextPage) break;
  }
  return entities;
}

/**
 * One CRM entity with its fields. listEntities returns entities whose
 * Properties come back empty; getentity is what carries the actual
 * fields, which is the only way to learn a folder's shape.
 */
export async function getEntity(
  entityId: number,
  includeIncoming = false,
): Promise<Record<string, unknown> | null> {
  const data = await sumitPost<{ Entity: Record<string, unknown> | null }>("/crm/data/getentity/", {
    EntityID: entityId,
    IncludeFields: true,
    // Entities pointing *at* this one — how a receipt file would reveal
    // the expense record made from it.
    IncludeIncomingProperties: includeIncoming,
  });
  return data.Entity;
}

/** One line of a document — what `getdetails` returns per item. */
export interface SumitDocumentItem {
  Quantity: number | null;
  UnitPrice: number | null;
  TotalPrice: number | null;
  /** VAT in ILS, stated separately from TotalPrice. */
  VAT: number | null;
  Description: string | null;
}

export interface SumitDocumentDetails {
  Document: { DocumentValue: number | null; CompanyValue: number | null; Type: string | number } | null;
  Items: SumitDocumentItem[] | null;
}

export function getDocumentDetails(documentId: number): Promise<SumitDocumentDetails> {
  return sumitPost<SumitDocumentDetails>("/accounting/documents/getdetails/", { DocumentID: documentId });
}

/**
 * The company's VAT rate on a date, **as a percentage** — 18, not 0.18.
 * Verified against the live account; divide by 100 before multiplying.
 */
export async function getVatRate(date?: Date | string): Promise<number> {
  const data = await sumitPost<{ Rate: number }>("/accounting/general/getvatrate/", {
    Date: date ? isoDate(date) : null,
  });
  return data.Rate;
}

/* ------------------------------------------------------------------ */
/* Payment links (v0.99) — see src/lib/paymentLinks.ts.                */
/* ------------------------------------------------------------------ */

export interface SumitPaymentCustomer {
  /** SUMIT's own id, when the client is already linked — it wins over the rest. */
  id?: number | null;
  name: string;
  phone?: string | null;
  email?: string | null;
}

export interface SumitPaymentItem {
  name: string;
  description?: string;
  unitPrice: number;
  quantity?: number;
}

/**
 * Asks SUMIT for a hosted payment page and returns its address.
 *
 * Prices are gross (`VATIncluded`), the way every figure a customer sees in
 * this app is. On success SUMIT sends the customer back to `redirectUrl`
 * with `OG-PaymentID` and `OG-ExternalIdentifier` added; the payment is only
 * believed once `getPayment` confirms it, since anyone can type a URL.
 */
export async function beginPaymentRedirect(input: {
  customer: SumitPaymentCustomer;
  items: SumitPaymentItem[];
  externalIdentifier: string;
  redirectUrl: string;
  cancelUrl: string;
  /** SUMIT's ceiling is 240. */
  expirationHours: number;
  /** Where SUMIT emails the receipt, if anywhere. */
  emailReceiptTo?: string | null;
  /** 0 for an order sold VAT-free. */
  vatRate?: number;
}): Promise<string> {
  const { customer } = input;
  const data = await sumitPost<{ RedirectURL: string | null }>("/billing/payments/beginredirect/", {
    Customer: customer.id
      ? { ID: customer.id }
      : {
          Name: customer.name,
          Phone: customer.phone || null,
          EmailAddress: customer.email || null,
          // Automatic: reuse a SUMIT customer matching every field given,
          // else create one. Phone and email narrow it past the name alone.
          SearchMode: 0,
        },
    Items: input.items.map((item) => ({
      // A fixed name with Automatic search reuses one income item per kind
      // of charge rather than creating a new item on every payment.
      Item: { Name: item.name, SearchMode: 0 },
      UnitPrice: item.unitPrice,
      Quantity: item.quantity ?? 1,
      Description: item.description ?? null,
    })),
    VATIncluded: true,
    ...(input.vatRate === 0 ? { VATRate: 0 } : {}),
    RedirectURL: input.redirectUrl,
    CancelRedirectURL: input.cancelUrl,
    ExternalIdentifier: input.externalIdentifier,
    ExpirationHours: input.expirationHours,
    SendUpdateByEmailAddress: input.emailReceiptTo || null,
  });
  if (!data?.RedirectURL) throw new SumitError("SUMIT returned no payment page address.");
  return data.RedirectURL;
}

/** What SUMIT says about one payment — the fields the links read. */
export interface SumitPayment {
  ID: number;
  CustomerID: number;
  Date: string | null;
  ValidPayment: boolean;
  Status: string | null;
  StatusDescription: string | null;
  Amount: number;
  ExternalIdentifier: string | null;
  DocumentID: number;
}

/** One payment by SUMIT's id (the `OG-PaymentID` a return carries). One call. */
export async function getPayment(paymentId: number): Promise<SumitPayment | null> {
  const data = await sumitPost<{ Payment: SumitPayment | null }>("/billing/payments/get/", { PaymentID: paymentId });
  return data?.Payment ?? null;
}

/**
 * Valid payments in a window, every page. One call per thousand — so the
 * nightly check of every open link is one call, where asking about each
 * link by id would be one apiece (and an unreturned customer gives no id).
 */
export async function listValidPayments(from: Date, to: Date): Promise<SumitPayment[]> {
  const all: SumitPayment[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await sumitPost<{ Payments: SumitPayment[] | null; HasNextPage: boolean }>(
      "/billing/payments/list/",
      { Date_From: from.toISOString(), Date_To: to.toISOString(), Valid: true, StartIndex: page * PAGE_SIZE },
    );
    all.push(...(data?.Payments ?? []));
    if (!data?.HasNextPage) break;
  }
  return all;
}
