"use client";

import Link from "next/link";
import { GemsLogo } from "@/components/GemsLogo";
import { HeaderSlotTarget } from "@/components/HeaderSlot";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LogOut } from "lucide-react";
import { logout } from "@/app/login/actions";
import { useVatView } from "@/components/VatViewContext";
import { useIsAdmin } from "@/components/RoleContext";
import { VAT_VIEW_LABEL, type VatView } from "@/lib/vatView";
import { STAFF_HOME } from "@/lib/roles";
import { WhatsNewButton } from "@/components/WhatsNew";
import { usePopoverDismiss } from "@/components/useOverlayDismiss";
import { JellyModeButton } from "@/components/JellyMode";
import { HideModeButton } from "@/components/HideMode";

/*
 * The desktop row. `/tasks` is deliberately **not** here: the same list is
 * a pane on the Dashboard, which is where a laptop reads it, and this row
 * is already six pills plus a VAT toggle, a version, a name and a sign-out
 * in about 1000px that cannot wrap. The page exists for the phone's bottom
 * bar, and a seventh pill would buy a second way to reach something this
 * screen already shows.
 */
const LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/orders", label: "Orders" },
  { href: "/week", label: "Week" },
  { href: "/events", label: "Events" },
  { href: "/clients", label: "Clients" },
  { href: "/expenses", label: "Expenses" },
  { href: "/biz-plan", label: "Biz Plan" },
  { href: "/settings", label: "Settings" },
];

/**
 * What a staff account is offered — the order list and the to-do list, and
 * nothing else. Tasks earns a pill here that the desktop row deliberately
 * does not give an admin: for an admin the same list is a pane on the
 * Dashboard, which a staff account cannot reach, so without this the page
 * would exist with no way in on a laptop.
 *
 * Hiding a link is not what stops anyone: `src/proxy.ts` refuses the other
 * four before they render, payload and all. This only stops the nav
 * offering four things that would bounce straight back.
 */
const STAFF_LINKS = [
  { href: "/orders", label: "Orders" },
  { href: "/prep", label: "Prep" },
  { href: "/tasks", label: "Tasks" },
  { href: "/week", label: "Week" },
];

/**
 * Two words max, so "TMP QA" gives TQ and a one-word name gives one
 * letter rather than two from the same word.
 */
/**
 * Two letters always (v0.105.2): a first and a last name give their
 * initials ("Anna K…" → AK), and a single name gives its first two letters
 * (Anna → AN, Aviv → AV) — one letter each made both founders "A".
 */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return [...words[0]].slice(0, 2).join("").toUpperCase();
  return words.slice(0, 2).map((w) => [...w][0]!.toUpperCase()).join("");
}

/**
 * What a phone's header calls the page, where the page has not put a
 * search box there (v0.80). Below the breakpoint the pills are gone, so
 * the Dashboard, Biz Plan and Settings opened under a bare wordmark with
 * nothing saying where you were. Tasks is left out: its list heads itself
 * with the same word and the count.
 */
const PHONE_TITLES: Record<string, string> = {
  "/": "Dashboard",
  "/biz-plan": "Biz Plan",
  "/settings": "Settings",
  "/prep": "Prep sheet",
  "/week": "Week plan",
};

export function Nav({ name, version }: { name: string; version: string }) {
  const activeHref = usePathname();
  const phoneTitle = PHONE_TITLES[activeHref];
  const header = useRef<HTMLElement>(null);

  /*
   * The header's real height, as `--header-h` on the page (v0.81), for
   * anything pinned under it — the Orders filters on a phone. Measured
   * rather than stated, because it is not one number: a page that puts a
   * search box in the slot makes it taller than one that does not.
   */
  useEffect(() => {
    const el = header.current;
    if (!el) return;
    const root = document.documentElement;
    const write = () => root.style.setProperty("--header-h", `${el.offsetHeight}px`);
    write();
    const observer = new ResizeObserver(write);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const admin = useIsAdmin();
  const links = admin ? LINKS : STAFF_LINKS;
  return (
    /* Below the breakpoint this row keeps only the wordmark: the six
       pills, the VAT toggle, the version, the name and sign-out are ~1000px
       of content that cannot wrap, and they move to `MobileNav` — the bar
       along the bottom and the sheet behind More. */
    /* A step slimmer on a phone (`max-md:py-3`): it is sticky, so every
       pixel of it is taken from the list under it for as long as you scroll. */
    <header ref={header} className="group/header print:hidden sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-line bg-cream/95 px-8 py-4 max-xl:px-5 max-[1150px]:px-4 backdrop-blur max-md:px-4 max-md:py-3">
      <div className="flex items-center gap-8 max-xl:gap-5 max-[1150px]:gap-3">
        {/* The mark itself, and still the way back to the Dashboard.
            Sized by height, and 40px rather than the 32 that would match
            the pills beside it: the script's hairlines close up below
            about 40 and it stops reading as a word at all. */}
        {/* The way back to the first page this account has — which for a
            staff account is the order list, since the Dashboard would only
            bounce them here again. */}
        <Link
          href={admin ? "/" : STAFF_HOME}
          aria-label={admin ? "Gems — dashboard" : "Gems — orders"}
          data-jiggle-item
          className="shrink-0 text-brand transition hover:opacity-70"
        >
          <GemsLogo className="h-10 w-auto" />
        </Link>
        <nav className="flex items-center gap-1 max-md:hidden">
          {links.map((link) => {
            const active = link.href === "/" ? activeHref === "/" : activeHref.startsWith(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                // One line always (v0.104.4): "Biz Plan" wrapped onto two in
                // a narrow window. The padding gives first.
                className={`rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap transition max-xl:px-3 max-[1150px]:px-1.5 max-[1150px]:text-[13px] ${
                  active ? "bg-black text-cream" : "text-ink-soft hover:bg-black/5 hover:text-ink"
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {/*
        The rest of the row on a phone, given to the page.

        Below the breakpoint everything on the right of this header moved to
        the bottom bar, leaving a sticky strip that was two thirds empty
        while the page under it spent a row of its own on a search box. A
        page with something to search hands it up here instead — and gets a
        search that stays put as the list scrolls, which the row never was.

        `md:hidden` on the mount point rather than on what goes in it, so a
        page portals into the slot without saying which width it is for.
      */}
      <HeaderSlotTarget className="header-slot ml-4 flex min-w-0 flex-1 items-center justify-end empty:hidden md:hidden" />
      {/* The page's name where the slot is empty — and only then, so a
          search box arriving in it takes the space without the title
          having to be told. */}
      {phoneTitle && (
        <h1 className="ml-4 min-w-0 flex-1 truncate text-right font-display text-xl font-extrabold text-ink md:hidden group-has-[.header-slot>*]/header:hidden">
          {phoneTitle}
        </h1>
      )}

      <div className="flex shrink-0 items-center gap-3 max-[1150px]:gap-2 max-md:hidden">
        {/* Every release again, on demand — for staff too, who are told
            about the ones that concern them. */}
        <WhatsNewButton />
        {/* Jelly mode — a toy, for everyone, off each new visit. */}
        <JellyModeButton />
        {/* Hide mode — money and client names blurred, for a screen
            somebody else can see. */}
        <HideModeButton />
        {/* The one control that governs what a shekel means, and so of no
            use at all to an account that is shown none. */}
        {/* Named on a laptop too (v0.87), as the phone's More sheet already
            names it: the switch changes every figure in the app, and two
            bare pills reading "incl. VAT / excl. VAT" did not say so. */}
        {admin && (
          <span className="flex items-center gap-1.5">
            {/* Dropped on the narrowest laptops (v0.104.4), where the row is
                otherwise ~40px too wide; the toggle keeps its hover. */}
            <span className="text-[11px] font-semibold text-ink-soft max-[1100px]:hidden">Money:</span>
            <VatViewToggle />
          </span>
        )}
        <AccountMenu name={name} version={version} />
      </div>
    </header>
  );
}

/**
 * Who is signed in, as their initials, opening the version and Sign out
 * (v0.104.4, the owner's pick). The name, the version and the sign-out
 * button were ~200px of a row the pills could not spare, and none of them
 * is read or pressed often — the version is answered when asked, and
 * leaving is a once-a-day act.
 */
function AccountMenu({ name, version }: { name: string; version: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  usePopoverDismiss(open, box, () => setOpen(false));
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${name} — account`}
        title={name}
        className="press flex h-9 w-9 items-center justify-center rounded-full bg-black text-xs font-bold text-cream"
      >
        {initials(name)}
      </button>
      {open && (
        <div
          role="menu"
          className="motion-drop absolute top-full right-0 z-40 mt-2 w-52 rounded-2xl border border-line bg-card p-2 shadow-xl"
        >
          <p className="px-3 pt-2 text-sm font-bold text-ink">{name}</p>
          {/* On every page — it's how you tell which version you're
              looking at. */}
          <p className="px-3 pb-2 font-mono text-[11px] text-ink-soft tabular-nums" title="App version">
            {version}
          </p>
          <form action={logout} className="border-t border-line pt-1">
            <button
              type="submit"
              role="menuitem"
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-ink hover:bg-black/5"
            >
              <LogOut size={15} aria-hidden />
              Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

/**
 * Which convention every money figure on every page is shown in.
 *
 * In the nav rather than on each page: the figures it governs sit on four
 * different screens, and a per-page control would let the Dashboard and
 * the Biz Plan disagree about what a shekel means. Two options both worth
 * seeing, so a toggle rather than a dropdown — the same call the calendar's
 * Monthly/Weekly switch makes.
 */
export function VatViewToggle() {
  const { view, setView } = useVatView();
  return (
    /*
      Stated in `currentColor` and the `--segmented-*` pair rather than in
      ink and cream, so the same toggle sits on the nav's cream and on the
      black More sheet without either call site saying which. It is the
      idiom `.money-rail` already uses for the fields and pickers inside
      it: a surface re-tones what it contains by setting two properties.
    */
    <div className="segmented flex items-center rounded-full border border-current/20 p-0.5" role="group" aria-label="VAT view">
      {(["gross", "net"] as VatView[]).map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => setView(option)}
          aria-pressed={view === option}
          title={option === "gross" ? "Show what customers pay" : "Show figures with VAT taken out"}
          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
            view === option
              ? "bg-[var(--segmented-fill)] text-[var(--segmented-ink)]"
              : "opacity-55 hover:opacity-100"
          }`}
        >
          {/* "VAT" goes on a laptop narrower than 1150px (v0.106), where the
              row gained the Week pill; the title still says it in full. */}
          {VAT_VIEW_LABEL[option].replace(/ VAT$/, "")}
          {VAT_VIEW_LABEL[option].endsWith(" VAT") && <span className="md:max-[1150px]:hidden"> VAT</span>}
        </button>
      ))}
    </div>
  );
}
