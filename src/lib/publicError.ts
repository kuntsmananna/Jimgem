/**
 * What a failed request may say about why it failed.
 *
 * A message we wrote on purpose — SUMIT's own sentence, the budget being
 * spent, a payment-link rule, Google withdrawing a token — is the useful
 * part of an error screen and is passed on. Anything else is our own
 * fault (a Postgres message naming a column, a TypeError) and goes to the
 * server log, with the screen saying only `fallback`: those messages
 * describe the database to whoever reads the response and help nobody
 * act. The routes that use this are admin-only, so this is tidiness and
 * defence in depth rather than the only lock.
 */

import { SumitError } from "./sumit";
import { SumitBudgetError, SumitBusyError } from "./sumitBudget";
import { PaymentLinkError } from "./paymentLinks";
import { RefreshRevokedError } from "./googleOAuth";

const SAYABLE = [SumitError, SumitBudgetError, SumitBusyError, PaymentLinkError, RefreshRevokedError];

export function sayableMessage(error: unknown): string | null {
  return SAYABLE.some((kind) => error instanceof kind) ? (error as Error).message : null;
}

/** The message to show for `error`, logging it under `what` when it is not one to show. */
export function publicMessage(error: unknown, what: string, fallback: string): string {
  const said = sayableMessage(error);
  if (said !== null) return said;
  console.error(`${what}:`, error);
  return fallback;
}
