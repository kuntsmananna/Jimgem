import { NextResponse } from "next/server";
import { refuseNonAdmin } from "@/lib/guard";
import { reconcileOpenLinks } from "@/lib/paymentLinks";
import { publicMessage } from "@/lib/publicError";

export const runtime = "nodejs";

/**
 * The nightly payment check, run now (v0.105.3): every open card payment
 * — orders and event sales — asked of SUMIT in one call, and any that was
 * paid recorded. Admins only; costs one metered call when anything is
 * open and none otherwise.
 */
export async function POST() {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  try {
    return NextResponse.json(await reconcileOpenLinks());
  } catch (error) {
    const message = publicMessage(error, "Payment check failed", "The check failed.");
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
