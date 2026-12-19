import { BadgeCheck, HandPlatter, Sparkles, Truck, type LucideIcon } from "lucide-react";
import { displayCount, hasDelivery, type Order } from "@/lib/orderTypes";

/*
 * Its own module (v0.108) so the prep sheet, the phone card and the review
 * step can read it without importing the whole Orders table.
 */

/**
 * The four extras an order can carry, each with its mark, how many, what a
 * hover says and what the phone's card writes. Stated once so the table's
 * slots and the card's chips cannot disagree about what an order needs —
 * `hasDelivery` and `displayCount` are the predicates everything else uses.
 */
export function extraSlots(
  order: Pick<Order, "displays" | "waitresses" | "kosher" | "deliveryCost">,
): { icon: LucideIcon; on: number; label: string; short: string }[] {
  const displays = displayCount(order.displays);
  const waitresses = order.waitresses ?? 0;
  const delivery = hasDelivery(order);
  return [
    {
      icon: Sparkles,
      on: displays,
      label: displays ? `Display × ${displays}` : "No display",
      short: `${displays} display${displays === 1 ? "" : "s"}`,
    },
    {
      icon: HandPlatter,
      on: waitresses,
      label: waitresses ? `Waitresses × ${waitresses}` : "No waitresses",
      short: `${waitresses} waitress${waitresses === 1 ? "" : "es"}`,
    },
    { icon: BadgeCheck, on: order.kosher ? 1 : 0, label: order.kosher ? "Kosher" : "Not kosher", short: "Kosher" },
    { icon: Truck, on: delivery ? 1 : 0, label: delivery ? "Delivery" : "No delivery — collected", short: "Delivery" },
  ];
}
