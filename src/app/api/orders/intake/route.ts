import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getContentPresets, getPackageTypes, getPaymentMethods, getPrices, getProductionStages } from "@/lib/settings";
import { createOrder } from "@/lib/orders";
import { findOrCreateClientByName } from "@/lib/clients";
import { scheduleCalendarSync } from "@/lib/calendarSync";
import { badRequest, readJson } from "@/lib/requestBody";
import { buildOrderInput, customerName, parseSiteOrder, siteMarker, type SiteLookups } from "@/lib/siteIntake";

export const runtime = "nodejs";

/** The order type and the "created by" name of an order from the website. */
const SITE_ORDER_TYPE = "אתר";

/**
 * A paid order from the public website lands here (server to server, from
 * gem-bites.com once Summit has confirmed the payment). There is no
 * session, so it is let past `proxy.ts` and checks a shared secret
 * (`ORDER_INTAKE_SECRET`) instead; with no secret set it refuses everything.
 * Safe to call twice: the site's order number is looked up first.
 */
function authorised(request: NextRequest): boolean {
  const secret = process.env.ORDER_INTAKE_SECRET;
  if (!secret || secret.length < 16) return false;
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  if (!authorised(request)) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  const body = await readJson(request);
  if (body instanceof NextResponse) return body;
  const site = parseSiteOrder(body);
  if (typeof site === "string") return badRequest(site);

  try {
    // The duplicate check and the lookups are independent, so they go out together: a real duplicate
    // is a rare retry, and the lookups it wastes cost almost nothing. The marker is followed by a
    // space or by the end of the notes, which the appended space covers.
    const [dup, types, presets, methods, prices, stages] = await Promise.all([
      getDb().query<{ id: number }>(`SELECT id FROM orders WHERE position($1 in coalesce(notes, '') || ' ') > 0 LIMIT 1`, [
        siteMarker(site.orderId) + " ",
      ]),
      getPackageTypes(),
      getContentPresets(),
      getPaymentMethods(),
      getPrices(),
      getProductionStages(),
    ]);
    if (dup.rows.length) return NextResponse.json({ id: dup.rows[0].id, duplicate: true });

    const client = await findOrCreateClientByName(customerName(site), site.phone);
    const lk: SiteLookups = {
      // Smallest first, so the first type with a given unit count wins.
      packageTypeByUnits: new Map([...types].reverse().map((t) => [t.unitsPerPackage, t.id])),
      presets: new Map(presets.map((p) => [p.name.toLowerCase(), p.flavors])),
      cardMethodId: methods.find((m) => /אשראי|כרטיס|credit|card/i.test(m.name))?.id ?? null,
      clientId: client.id,
    };

    const built = buildOrderInput(site, lk, {
      vatRate: prices.vat_rate,
      orderType: SITE_ORDER_TYPE,
      stageKey: stages.find((st) => st.label.toLowerCase() === "paid")?.key,
    });
    if ("error" in built) return NextResponse.json({ error: built.error }, { status: 422 });
    const order = await createOrder(built.input, SITE_ORDER_TYPE);
    // Put it in every connected calendar now rather than at the nightly net.
    scheduleCalendarSync(request.nextUrl.origin);
    return NextResponse.json({ id: order.key, unmapped: built.unmapped }, { status: 201 });
  } catch (error) {
    console.error("Failed to take a website order:", error);
    return NextResponse.json({ error: "Failed to create order." }, { status: 500 });
  }
}
