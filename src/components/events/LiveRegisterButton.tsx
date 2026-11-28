"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Store } from "lucide-react";

/**
 * A floating way back to the register while an event is selling today
 * (v0.104.12, the owner's ask) — on every page of the app, so a seller who
 * stepped out to look an order up is one tap from the till. Admins only,
 * as the register is; not drawn on the register itself, nor on that
 * event's own pages where the "On the day" card already leads there.
 *
 * Bottom-left on a phone, clear of the bar: the list pages keep their own
 * floating Add at the bottom right. Bottom-right on a laptop, where no
 * page has one.
 */
export function LiveRegisterButton({ events }: { events: { id: number; name: string }[] }) {
  const path = usePathname();
  if (events.length === 0) return null;
  const only = events.length === 1 ? events[0] : null;
  const href = only ? `/events/${only.id}/register` : "/events";
  // Not on the register, nor on a live event's own pages — the On the day
  // card already leads to the register there, and the button sat over the
  // setup form's last fields.
  if (path.startsWith("/events/") && path.endsWith("/register")) return null;
  if (events.some((event) => path === `/events/${event.id}` || path.startsWith(`/events/${event.id}/`))) return null;
  return (
    <Link
      href={href}
      aria-label={only ? `Open the register — ${only.name}` : "Events selling today"}
      className="press motion-rise fixed z-30 flex max-w-[15rem] items-center gap-2 rounded-full bg-black py-3 ps-3.5 pe-4 text-sm font-bold text-cream shadow-xl print:hidden md:right-6 md:bottom-6 max-md:bottom-[calc(4.75rem+env(safe-area-inset-bottom))] max-md:left-4"
    >
      <span className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent">
        <span className="proof-ring absolute inset-0 rounded-full bg-accent/60" aria-hidden />
        <Store size={15} className="relative" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block leading-tight">Register</span>
        <span className="block truncate text-[11px] leading-tight font-semibold text-cream/70">
          {only ? only.name : `${events.length} events today`}
        </span>
      </span>
    </Link>
  );
}
