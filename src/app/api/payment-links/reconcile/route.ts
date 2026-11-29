import { NextResponse } from "next/server";
import { refuseNonAdmin } from "@/lib/guard";
import { reconcileOpenLinks } from "@/lib/paymentLinks";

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
    return NextResponse.json({ error: error instanceof Error ? error.message : "The check failed." }, { status: 502 });
  }
}
