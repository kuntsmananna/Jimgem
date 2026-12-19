import { NextRequest, NextResponse } from "next/server";
import {
  createFlavor,
  createPackageType,
  createPaymentMethod,
  createExpenseCategory,
  createContentPreset,
  createOrderType,
  createProductionStage,
  createDisplayOption,
  createDeliveryOption,
} from "@/lib/settings";
import { refuseNonAdmin } from "@/lib/guard";
import { createIngredient } from "@/lib/ingredients";
import { currentEditor } from "@/lib/editor";
import { badRequest, readJson } from "@/lib/requestBody";
import { parseIngredientInput, parseSettingsInput } from "@/lib/validate";

export const runtime = "nodejs";

/**
 * Adds a row to one of the owner's lists. Every body is read through
 * `parseSettingsInput` (v0.107) — these used `Number()` and `!!` on
 * whatever arrived, so a price of "abc" was NaN and a blank name was kept.
 */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/settings/[resource]">) {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  const { resource } = await ctx.params;
  const body = await readJson(request);
  if (body instanceof NextResponse) return body;

  try {
    if (resource === "ingredients") {
      const parsed = parseIngredientInput(body);
      if (!parsed.ok) return badRequest(parsed.error);
      return NextResponse.json(await createIngredient(parsed.value, await currentEditor()), { status: 201 });
    }
    const parsed = parseSettingsInput(resource, body);
    if (!parsed) return NextResponse.json({ error: `Unknown resource: ${resource}` }, { status: 404 });
    if (!parsed.ok) return badRequest(parsed.error);
    const input = parsed.value;
    switch (input.resource) {
      case "flavors":
        return NextResponse.json(await createFlavor(input.value), { status: 201 });
      case "package-types":
        return NextResponse.json(await createPackageType(input.value), { status: 201 });
      case "payment-methods":
        return NextResponse.json(await createPaymentMethod(input.value.name), { status: 201 });
      case "expense-categories":
        return NextResponse.json(await createExpenseCategory(input.value.name), { status: 201 });
      case "order-types":
        return NextResponse.json(await createOrderType(input.value), { status: 201 });
      case "stages":
        return NextResponse.json(await createProductionStage(input.value), { status: 201 });
      case "displays":
        return NextResponse.json(await createDisplayOption(input.value), { status: 201 });
      case "deliveries":
        return NextResponse.json(await createDeliveryOption(input.value), { status: 201 });
      case "presets":
        return NextResponse.json(await createContentPreset(input.value), { status: 201 });
    }
  } catch (error) {
    console.error(`Failed to create ${resource}:`, error);
    return NextResponse.json({ error: "Failed to create." }, { status: 500 });
  }
}
