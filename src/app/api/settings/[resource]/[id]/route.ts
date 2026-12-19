import { NextRequest, NextResponse } from "next/server";
import {
  updateFlavor,
  archiveFlavor,
  updatePackageType,
  archivePackageType,
  updatePaymentMethod,
  archivePaymentMethod,
  updateExpenseCategory,
  archiveExpenseCategory,
  updateContentPreset,
  archiveContentPreset,
  updateOrderType,
  archiveOrderType,
  updateProductionStage,
  archiveProductionStage,
  updateDisplayOption,
  archiveDisplayOption,
  updateDeliveryOption,
  archiveDeliveryOption,
} from "@/lib/settings";
import { refuseNonAdmin } from "@/lib/guard";
import { archiveIngredient, updateIngredient } from "@/lib/ingredients";
import { currentEditor } from "@/lib/editor";
import { NotFoundError } from "@/lib/db";
import { badRequest, readJson } from "@/lib/requestBody";
import { parseIngredientInput, parseRowId, parseSettingsInput, readArchive } from "@/lib/validate";

export const runtime = "nodejs";

const ARCHIVE: Record<string, (id: number) => Promise<void>> = {
  flavors: archiveFlavor,
  "package-types": archivePackageType,
  "payment-methods": archivePaymentMethod,
  "expense-categories": archiveExpenseCategory,
  "order-types": archiveOrderType,
  stages: archiveProductionStage,
  displays: archiveDisplayOption,
  deliveries: archiveDeliveryOption,
  presets: archiveContentPreset,
  ingredients: archiveIngredient,
};

/**
 * Edits or archives one row of an owner's list. `{ archive: true }` is
 * read strictly (v0.107) — `"false"` used to archive — and an edit goes
 * through the same parser as an add.
 */
export async function PATCH(
  request: NextRequest,
  ctx: RouteContext<"/api/settings/[resource]/[id]">,
) {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  const { resource, id } = await ctx.params;
  const numericId = parseRowId(id);
  if (numericId === null) return badRequest("That isn't a row on the list.");
  const body = await readJson(request);
  if (body instanceof NextResponse) return body;

  try {
    const archive = readArchive(body);
    if (archive === true) {
      const run = Object.hasOwn(ARCHIVE, resource) ? ARCHIVE[resource] : undefined;
      if (!run) return NextResponse.json({ error: `Unknown resource: ${resource}` }, { status: 404 });
      await run(numericId);
      return NextResponse.json({ ok: true });
    }
    if (resource === "ingredients") {
      const parsed = parseIngredientInput(body);
      if (!parsed.ok) return badRequest(parsed.error);
      return NextResponse.json(await updateIngredient(numericId, parsed.value, await currentEditor()));
    }
    const parsed = parseSettingsInput(resource, body);
    if (!parsed) return NextResponse.json({ error: `Unknown resource: ${resource}` }, { status: 404 });
    if (!parsed.ok) return badRequest(parsed.error);
    const input = parsed.value;
    switch (input.resource) {
      case "flavors":
        return NextResponse.json(await updateFlavor(numericId, input.value));
      case "package-types":
        return NextResponse.json(await updatePackageType(numericId, input.value));
      case "payment-methods":
        return NextResponse.json(await updatePaymentMethod(numericId, input.value.name));
      case "expense-categories":
        return NextResponse.json(await updateExpenseCategory(numericId, input.value.name));
      case "order-types":
        return NextResponse.json(await updateOrderType(numericId, input.value));
      case "stages":
        return NextResponse.json(await updateProductionStage(numericId, input.value));
      case "displays":
        return NextResponse.json(await updateDisplayOption(numericId, input.value));
      case "deliveries":
        return NextResponse.json(await updateDeliveryOption(numericId, input.value));
      case "presets":
        return NextResponse.json(await updateContentPreset(numericId, input.value));
    }
  } catch (error) {
    if (error instanceof NotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    console.error(`Failed to update ${resource}/${id}:`, error);
    return NextResponse.json({ error: "Failed to update." }, { status: 500 });
  }
}
