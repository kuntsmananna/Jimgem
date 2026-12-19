import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, isMissingTable } from "@/lib/db";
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
 *
 * And safe to call twice *at once* (v0.107): a retry fired while the first
 * request is still working used to pass the same duplicate check and make
 * a second order. The site's number is now claimed first, in
 * `site_order_claims` (migration 045), whose primary key lets one request
 * through; before that migration is run the claim is skipped and the old
 * notes check is all there is.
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

  // `true` claimed, `false` someone else holds it, `null` no table yet.
  let claimed: boolean | null = null;
  try {
    const { rows } = await getDb().query<{ site_order_id: string }>(
      // A claim left by a request that died before finishing is retaken
      // after five minutes, or the order could never come in at all.
      `INSERT INTO site_order_claims (site_order_id) VALUES ($1)
       ON CONFLICT (site_order_id) DO UPDATE SET created_at = now()
         WHERE site_order_claims.order_id IS NULL AND site_order_claims.created_at < now() - interval '5 minutes'
       RETURNING site_order_id`,
      [site.orderId],
    );
    claimed = rows.length > 0;
  } catch (error) {
    if (!isMissingTable(error, "site_order_claims")) {
      console.error("Failed to claim a website order:", error);
      return NextResponse.json({ error: "Failed to create order." }, { status: 500 });
    }
  }
  if (claimed === false) {
    const { rows } = await getDb().query<{ order_id: number | null }>(
      "SELECT order_id FROM site_order_claims WHERE site_order_id = $1",
      [site.orderId],
    );
    const id = rows[0]?.order_id ?? null;
    // Null: the first request is still making it — the site should retry.
    if (id === null) return NextResponse.json({ error: "This order is being taken already." }, { status: 409 });
    return NextResponse.json({ id, duplicate: true });
  }
  /** Lets the site's number go again when this request made nothing. */
  const release = async () => {
    if (claimed) {
      await getDb()
        .query("DELETE FROM site_order_claims WHERE site_order_id = $1 AND order_id IS NULL", [site.orderId])
        .catch(() => undefined);
    }
  };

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
    if (dup.rows.length) {
      if (claimed) {
        await getDb().query("UPDATE site_order_claims SET order_id = $2 WHERE site_order_id = $1", [
          site.orderId,
          dup.rows[0].id,
        ]);
      }
      return NextResponse.json({ id: dup.rows[0].id, duplicate: true });
    }

    const lk: SiteLookups = {
      // Smallest first, so the first type with a given unit count wins.
      packageTypeByUnits: new Map([...types].reverse().map((t) => [t.unitsPerPackage, t.id])),
      presets: new Map(presets.map((p) => [p.name.toLowerCase(), p.flavors])),
      cardMethodId: methods.find((m) => /אשראי|כרטיס|credit|card/i.test(m.name))?.id ?? null,
      clientId: null,
    };

    const built = buildOrderInput(site, lk, {
      vatRate: prices.vat_rate,
      orderType: SITE_ORDER_TYPE,
      stageKey: stages.find((st) => st.label.toLowerCase() === "paid")?.key,
    });
    if ("error" in built) {
      await release();
      return NextResponse.json({ error: built.error }, { status: 422 });
    }
    // Only once the order is known to be takeable (v0.107): a 422 used to
    // leave a client behind for an order that was never made.
    const client = await findOrCreateClientByName(customerName(site), site.phone);
    const order = await createOrder({ ...built.input, clientId: client.id }, SITE_ORDER_TYPE);
    if (claimed) {
      await getDb().query("UPDATE site_order_claims SET order_id = $2 WHERE site_order_id = $1", [
        site.orderId,
        Number(order.key),
      ]);
    }
    // Put it in every connected calendar now rather than at the nightly net.
    scheduleCalendarSync(request.nextUrl.origin);
    return NextResponse.json({ id: order.key, unmapped: built.unmapped }, { status: 201 });
  } catch (error) {
    await release();
    console.error("Failed to take a website order:", error);
    return NextResponse.json({ error: "Failed to create order." }, { status: 500 });
  }
}
