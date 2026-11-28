"use client";

import { useState } from "react";
import { CircleHelp } from "lucide-react";
import { WhatsNew } from "@/components/WhatsNew";
import { ANNOUNCEMENTS, EVENTS_HELP, EVENTS_HELP_ORDER } from "@/lib/announcement";

type HelpPage = keyof typeof EVENTS_HELP;

/**
 * "How it works" on the Events screens (v0.104.12): the same pages the
 * event-sales release was announced with, opened again where they apply —
 * all six on the Events list and the setup screen, the day's four on the
 * On the day card, the selling three on the register, and getting ready
 * plus self-service on the signs. Shown in the order `pages` names them.
 */
export function EventsHelp({
  pages = [...EVENTS_HELP_ORDER],
  label = "How it works",
  tone = "light",
  compact = false,
}: {
  pages?: HelpPage[];
  label?: string;
  /** `dark` on the black On the day card. */
  tone?: "light" | "dark";
  /** The mark alone (v0.105.1, the owner's call) — the label becomes its name and tooltip. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ids = pages.map((page) => EVENTS_HELP[page]);
  const shown = ids.map((id) => ANNOUNCEMENTS.find((a) => a.id === id)).filter((a) => a !== undefined);
  return (
    <>
      {compact ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={label}
          title={label}
          className="press flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-band hover:text-ink"
        >
          <CircleHelp size={19} aria-hidden />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`press inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold whitespace-nowrap ${
            tone === "dark" ? "border border-cream/30 text-cream" : "border border-line bg-card text-ink"
          }`}
        >
          <CircleHelp size={15} aria-hidden />
          {label}
        </button>
      )}
      {open && <WhatsNew announcements={shown} replay title="How it works" onClose={() => setOpen(false)} />}
    </>
  );
}
