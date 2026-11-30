import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { createOrder } from "@/lib/orders";
import { findOrCreateClientByName } from "@/lib/clients";
import { scheduleCalendarSync } from "@/lib/calendarSync";
import { badRequest, readJson } from "@/lib/requestBody";
import { buildOrderInput, parseSiteOrder, siteMarker, type SiteLookups } from "@/lib/siteIntake";

export const runtime = "nodejs";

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
    const db = getDb();
    const marker = siteMarker(site.orderId);
    const dup = await db.query<{ id: number }>(
      `SELECT id FROM orders WHERE position($1 in coalesce(notes, '')) > 0 LIMIT 1`,
      [marker + " "],
    );
    // The marker is followed by " |" or the end of the notes, so match both.
    const dup2 = dup.rows.length
      ? dup
      : await db.query<{ id: number }>(`SELECT id FROM orders WHERE notes = $1 OR notes LIKE $2 LIMIT 1`, [
          marker,
          marker + " |%",
        ]);
    if (dup2.rows.length) return NextResponse.json({ id: dup2.rows[0].id, duplicate: true });

    const [types, presets, methods, vat, orderType, stage] = await Promise.all([
      db.query<{ id: number; units_per_package: number }>(
        `SELECT id, units_per_package FROM package_types WHERE archived_at IS NULL ORDER BY id`,
      ),
      db.query<{ name: string; flavor_id: number; share: string }>(
        `SELECT p.name, f.flavor_id, f.share FROM content_presets p
           JOIN content_preset_flavors f ON f.preset_id = p.id
          WHERE p.archived_at IS NULL ORDER BY p.id, f.position`,
      ),
      db.query<{ id: number; name: string }>(`SELECT id, name FROM payment_methods WHERE archived_at IS NULL`),
      db.query<{ amount: string }>(`SELECT amount FROM prices WHERE key = 'vat_rate'`),
      db.query<{ name: string }>(`SELECT name FROM order_types WHERE archived_at IS NULL AND name = $1`, ["אתר"]),
      db.query<{ key: string }>(
        `SELECT key FROM production_stages WHERE archived_at IS NULL AND lower(label) = 'paid' ORDER BY position LIMIT 1`,
      ),
    ]);

    const lk: SiteLookups = {
      packageTypeByUnits: new Map(),
      presets: new Map(),
      cardMethodId: methods.rows.find((m) => /אשראי|כרטיס|credit|card/i.test(m.name))?.id ?? null,
      clientId: null,
    };
    for (const t of types.rows) if (!lk.packageTypeByUnits.has(t.units_per_package)) lk.packageTypeByUnits.set(t.units_per_package, t.id);
    for (const r of presets.rows) {
      const key = r.name.toLowerCase();
      lk.presets.set(key, [...(lk.presets.get(key) ?? []), { flavorId: r.flavor_id, share: Number(r.share) }]);
    }
    const client = await findOrCreateClientByName(`${site.first} ${site.last}`.trim(), site.phone);
    lk.clientId = client.id;

    const built = buildOrderInput(site, lk, {
      vatRate: Number(vat.rows[0]?.amount ?? 18),
      // Falls back to a plain label if the owner has not added the type.
      orderType: orderType.rows[0]?.name ?? "אתר",
      stageKey: stage.rows[0]?.key,
    });
    if ("error" in built) return NextResponse.json({ error: built.error }, { status: 422 });
    const order = await createOrder(built.input, "אתר");
    // Put it in every connected calendar now rather than at the nightly net.
    scheduleCalendarSync(request.nextUrl.origin);
    return NextResponse.json({ id: order.key, unmapped: built.unmapped }, { status: 201 });
  } catch (error) {
    console.error("Failed to take a website order:", error);
    return NextResponse.json({ error: "Failed to create order." }, { status: 500 });
  }
}
