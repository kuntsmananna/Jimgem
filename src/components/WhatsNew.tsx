"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  BadgeCheck,
  Banknote,
  BellRing,
  Boxes,
  ChefHat,
  Briefcase,
  Cake,
  HandPlatter,
  CalendarDays,
  Columns3,
  CreditCard,
  Filter,
  Landmark,
  MousePointer2,
  Palette,
  Printer,
  Receipt,
  ShoppingBasket,
  Sparkles,
  SquareCheck,
  TrendingUp,
  Truck,
  UserRound,
  type LucideIcon,
  Clock,
  LogIn,
  Mail,
  RefreshCw,
  MapPin,
  Store,
  Tag,
  Coins,
  QrCode,
  PackageCheck,
  ChartColumn,
  ScanLine,
  Check,
} from "lucide-react";
import QRCode from "qrcode";
import { cubeColors } from "@/components/JellyLoader";
import { Modal, useModalScroller } from "@/components/Modal";
import { JellyBlob, WiggleLines } from "@/components/JellyMode";
import { SwitchExplainer } from "@/components/HoverCard";
import { flavorCubeGradient } from "@/lib/flavorStyle";
import { SERIES_COLORS } from "@/lib/chartPalette";
import { announcementsFor, type Announcement, type AnnouncementArt, type ItemIcon } from "@/lib/announcement";
import { useRole } from "@/components/RoleContext";

const noSubscription = () => () => {};

const ITEM_ICON: Record<ItemIcon, LucideIcon> = {
  amount: Receipt,
  card: CreditCard,
  filter: Filter,
  palette: Palette,
  lift: TrendingUp,
  hover: MousePointer2,
  jelly: Boxes,
  day: CalendarDays,
  columns: Columns3,
  extras: Truck,
  select: SquareCheck,
  basket: ShoppingBasket,
  print: Printer,
  recipe: ChefHat,
  bell: BellRing,
  clock: Clock,
  login: LogIn,
  mail: Mail,
  sync: RefreshCw,
  store: Store,
  deal: Tag,
  cash: Coins,
  qr: QrCode,
  handover: PackageCheck,
  stats: ChartColumn,
};

/**
 * The "what's new" popup, shown once to each person on their next visit
 * after a release (the app layout decides what there is to show — see
 * `getSeenAnnouncements` and `unseenFor`).
 *
 * **Several releases are pages of one popup**, newest first, with Back and
 * Next and a dot per page. Somebody who missed one release and then came
 * back for the next would otherwise get two popups in two visits, the
 * older one arriving after the newer and describing a page that has since
 * moved on. Every page is mounted and stacked in one grid cell, so the
 * popup is as tall as its tallest page and does not jump between them —
 * the same reason the order form keeps one fixed body across its tabs.
 * The arrow keys page too, from anywhere in the popup.
 *
 * Any way of closing it counts as having seen *all* of it: Got it, the
 * close button, Escape, a click on the dim. Asking somebody to find the one
 * button that "really" dismisses an announcement is how it comes back
 * tomorrow and gets resented, and closing on page one is an answer about
 * the rest as well. The dismissal is sent and not awaited — if it fails,
 * the worst case is seeing the popup once more.
 *
 * **Browser only.** Every other popup opens from a click, so `Modal`'s
 * portal to `document.body` has never had to survive a server render; this
 * one is open on arrival and would. `useSyncExternalStore` answers false on
 * the server and true on the client in the same pass that hydrates, the
 * trick `useMediaQuery` uses, so nothing renders until there is a body.
 */
export function WhatsNew({
  announcements,
  replay = false,
  title = "What's new",
  onClose,
}: {
  announcements: Announcement[];
  /** "What's new" on arrival; the Events help opens the same pages as "How it works". */
  title?: string;
  /**
   * Opened on purpose from the nav's button (`WhatsNewButton`) to read the
   * releases again, rather than on arrival: nothing is recorded on close,
   * since every page was already seen to be offered there.
   */
  replay?: boolean;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(true);
  const inBrowser = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  if (!open || !inBrowser) return null;

  const dismiss = () => {
    setOpen(false);
    onClose?.();
    if (replay) return;
    void fetch("/api/announcements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: announcements.map((announcement) => announcement.id) }),
    }).catch(() => {});
  };

  return (
    // Short, because a popup's title shares its header with the close
    // button and is cut off past ~14 characters on a phone — each page's
    // own heading says which release it is.
    <Modal title={title} icon={<Sparkles size={16} />} onClose={dismiss}>
      <Pages announcements={announcements} onDone={dismiss} />
    </Modal>
  );
}

/**
 * How long after a page turn the button under the pointer refuses to close
 * the popup. Next and Got it are the same button in the same place, so a
 * double-click on Next would otherwise turn to the last page and close it
 * before a word of it was read — and closing records it as seen.
 */
const TURN_GRACE_MS = 450;

/**
 * The pages and their controls. A component of its own because it lives
 * *inside* the `Modal`, which is what lets it ask for the popup's scroll
 * box (`useModalScroller`) instead of hunting the DOM for one.
 */
function Pages({ announcements, onDone }: { announcements: Announcement[]; onDone: () => void }) {
  const [page, setPage] = useState(0);
  const scroller = useModalScroller();
  const primary = useRef<HTMLButtonElement | null>(null);
  const turnedAt = useRef<number | null>(null);
  const count = announcements.length;
  const last = page === count - 1;

  // Every page turn — Next, Back, a dot, an arrow key — goes through
  // here, so the grace window and the scroll-to-top cannot differ between
  // them. Relative, so the keyboard listener needs no current page.
  const turnBy = useCallback(
    (delta: number) => {
      turnedAt.current = performance.now();
      setPage((p) => Math.min(count - 1, Math.max(0, p + delta)));
    },
    [count],
  );

  // Focus without scrolling: `autoFocus` scrolled the popup down to the
  // button, which on a phone hid the title and the picture above the fold.
  // After a page turn the popup goes back to its top, since on a phone
  // Next was pressed from the bottom of the last page.
  useEffect(() => {
    primary.current?.focus({ preventScroll: true });
    if (turnedAt.current !== null) scroller?.scrollTo({ top: 0 });
  }, [page, scroller]);

  // The arrow keys page from anywhere in the popup — clicking the picture
  // or the title band moves focus off the buttons, and the keys should not
  // stop working because of it. On the document, like Escape is, and
  // subscribed once: the step is relative, so it needs no current page.
  useEffect(() => {
    if (count < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (delta === 0) return;
      e.preventDefault();
      turnBy(delta);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [count, turnBy]);

  const pressPrimary = () => {
    if (!last) return turnBy(1);
    if (turnedAt.current !== null && performance.now() - turnedAt.current < TURN_GRACE_MS) return;
    onDone();
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="grid">
        {announcements.map((announcement, i) => (
          <section
            key={announcement.id}
            className={`col-start-1 row-start-1 flex flex-col gap-5 ${i === page ? "motion-fade" : "invisible"}`}
          >
            <Page announcement={announcement} />
          </section>
        ))}
      </div>
      <div className="flex items-center gap-3">
        {count > 1 && (
          <div role="group" aria-label={`Page ${page + 1} of ${count}`} className="flex items-center">
            {announcements.map((announcement, i) => (
              <button
                key={announcement.id}
                type="button"
                aria-label={`Page ${i + 1} of ${count}`}
                aria-current={i === page ? "step" : undefined}
                onClick={() => turnBy(i - page)}
                className="group flex h-8 items-center px-1"
              >
                <span
                  className={`h-1.5 rounded-full transition-all duration-150 ${
                    i === page ? "w-4 bg-ink" : "w-1.5 bg-ink/25 group-hover:bg-ink/50"
                  }`}
                />
              </button>
            ))}
          </div>
        )}
        <span className="flex-1 max-md:hidden" />
        {page > 0 && (
          <button
            type="button"
            onClick={() => turnBy(-1)}
            className="press rounded-full px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-ink/[0.06] hover:text-ink max-md:py-3"
          >
            Back
          </button>
        )}
        <button
          type="button"
          ref={primary}
          onClick={pressPrimary}
          // A held Enter repeats the click: the first press turns the page
          // and the repeats would land on Got it.
          onKeyDown={(e) => {
            if (e.repeat && e.key === "Enter") e.preventDefault();
          }}
          className="press rounded-full bg-black px-5 py-2 text-sm font-semibold text-cream max-md:flex-1 max-md:py-3"
        >
          {last ? "Got it" : "Next"}
        </button>
      </div>
    </div>
  );
}

/**
 * Each page's picture by its `art` key. A `Record` over every key, so a
 * picture named in announcement.ts and not drawn here fails the build
 * instead of quietly showing the Paid-by one.
 */
const ART: Record<AnnouncementArt, () => React.JSX.Element> = {
  "paid-by": Illustration,
  refresh: RefreshIllustration,
  "orders-table": OrdersTableIllustration,
  "jelly-mode": JellyModeIllustration,
  "prep-sheet": PrepSheetIllustration,
  "food-cost": FoodCostIllustration,
  "due-soon": DueSoonIllustration,
  "sign-in": SignInIllustration,
  calendar: CalendarIllustration,
  "order-times": OrderTimesIllustration,
  "events-setup": EventsSetupIllustration,
  register: RegisterIllustration,
  "self-service": SelfServiceIllustration,
  "event-table": EventTableIllustration,
  "event-before": EventBeforeIllustration,
  "event-hand-over": EventHandOverIllustration,
  "week-plan": WeekPlanIllustration,
};

/** One release: its picture, its heading, what it changed. */
function Page({ announcement }: { announcement: Announcement }) {
  const Art = ART[announcement.art];
  return (
    <>
      <Art />
      <div className="flex flex-col gap-1.5">
        <h3 className="font-display text-lg leading-tight font-extrabold tracking-tight text-ink">
          {announcement.title}
        </h3>
        <p className="text-sm leading-relaxed text-ink">{announcement.lede}</p>
      </div>
      <ul className="flex flex-col gap-3.5">
        {announcement.items.map((item) => {
          const Icon = ITEM_ICON[item.icon];
          return (
            <li key={item.title} className="flex gap-3">
              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-black text-cream">
                <Icon size={15} />
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-bold text-ink">{item.title}</span>
                <span className="text-[13px] leading-snug text-ink-soft">{item.text}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/**
 * The release in one picture: an order row with its amount underlined,
 * the black breakdown card that hovering it opens, and the three Paid by
 * chips — drawn from the app's own pieces (the same chip shapes, the same
 * black card) so it reads as a glimpse of the page rather than as clip
 * art. A few jelly cubes in the house flavours sit behind it, lit by
 * `flavorCubeGradient` like the Settings swatches.
 *
 * Purely decorative markup, so it is hidden from screen readers; the
 * list under it says everything it shows.
 */
function Illustration() {
  return (
    <div
      aria-hidden
      className="relative h-48 overflow-hidden rounded-2xl bg-band"
    >
      {/* Jelly cubes, scattered behind the scene. */}
      <Cube color={SERIES_COLORS.berry} className="top-4 left-5 size-9 rotate-[-12deg]" />
      <Cube color={SERIES_COLORS.jasmine} className="right-[42%] bottom-3 size-6 rotate-[10deg] max-md:hidden" />
      <Cube color={SERIES_COLORS.midori} className="top-6 right-6 size-6 rotate-[18deg]" />
      <Cube color={SERIES_COLORS.royale} className="right-16 bottom-4 size-8 rotate-[-6deg]" />

      {/* The order row. */}
      <div className="absolute top-10 left-1/2 flex w-[19rem] -translate-x-[62%] items-center gap-2.5 rounded-xl bg-card px-3 py-2.5 shadow-md max-md:w-[16rem] max-md:-translate-x-[58%]">
        <span className="text-[13px] font-semibold text-ink">Noa</span>
        <span className="flex-1" />
        <span className="border-b border-dotted border-ink-soft/60 text-[13px] font-bold tabular-nums text-ink">
          ₪6,053
        </span>
        <span className="flex items-center gap-1 rounded-full bg-black/[0.06] px-2 py-0.5 text-[10px] font-semibold text-ink">
          <CreditCard size={10} />
          Credit card
        </span>
      </div>

      {/* The breakdown card that hovering the amount opens. */}
      <div className="absolute top-[4.6rem] left-1/2 w-40 -translate-x-[18%] rotate-[2deg] rounded-xl bg-black p-3 text-[10px] text-cream/80 shadow-xl max-md:top-[4.2rem] max-md:-translate-x-[8%]">
        <Line label="Jelly" value="₪4,200" />
        <Line label="Delivery" value="₪250" />
        <Line label="Display" value="₪300" />
        <Line label="Waitressing" value="₪800" />
        <div className="my-1 border-t border-cream/20" />
        <Line label="Total" value="₪6,053" strong />
      </div>

      {/* The three methods, as the chips the table wears. */}
      <div className="absolute bottom-4 left-5 flex flex-col gap-1.5 max-md:left-3">
        <Chip icon={<Banknote size={10} />} label="Cash" />
        <Chip icon={<CreditCard size={10} />} label="Credit card" />
        <Chip icon={<Landmark size={10} />} label="Bank transfer" />
      </div>
    </div>
  );
}

function Cube({ color, className }: { color: (typeof SERIES_COLORS)[keyof typeof SERIES_COLORS]; className: string }) {
  return (
    <span
      className={`absolute rounded-md opacity-80 shadow-sm ${className}`}
      style={{ background: flavorCubeGradient(color) }}
    />
  );
}

function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 leading-relaxed ${strong ? "text-[11px] font-bold text-cream" : ""}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function Chip({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <span className="flex w-fit items-center gap-1 rounded-full bg-card px-2 py-0.5 text-[10px] font-semibold text-ink shadow-sm">
      {icon}
      {label}
    </span>
  );
}

/**
 * The v0.74 refresh in one picture, built from the pieces it introduced:
 * three order rows with the middle one lifted off the list and casting
 * its warm shadow, sharp flavour cubes in the units column, a dark detail
 * card hanging under one of them, and a small heap of jelly — the loader —
 * settled in the corner.
 *
 * Static on purpose: the popup is read, and a picture that moves under the
 * words competes with them. The real loader moves; this one is its photo.
 */
function RefreshIllustration() {
  const row =
    "absolute left-6 right-28 flex h-9 items-center gap-2.5 rounded-xl bg-card/75 px-3 text-[11px] shadow-[inset_0_0_0_1px_var(--color-line)] max-md:right-6";
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <div className={`${row} top-5`}>
        <span className="rounded-full bg-tile-peach px-2 py-0.5 font-bold">Queued</span>
        <span className="font-semibold">Noa</span>
        <span className="flex-1" />
        <Cubes colors={[SERIES_COLORS.berry, SERIES_COLORS.jasmine]} />
        <span className="font-bold">240</span>
      </div>
      <div
        className={`${row} top-[3.9rem] z-10 -translate-y-[2px] bg-[#fffdfb] shadow-[0_0_0_1px_#f2e6de,0_4px_10px_-4px_rgb(150_95_65/0.2),0_18px_34px_-14px_rgb(150_95_65/0.4)]`}
      >
        <span className="rounded-full bg-tile-sage px-2 py-0.5 font-bold">Ready</span>
        <span className="font-semibold">Bilduts</span>
        <span className="flex-1" />
        <Cubes colors={[SERIES_COLORS.royale]} />
        <span className="border-b border-dotted border-ink-soft/60 font-bold">120</span>
      </div>
      <div className={`${row} top-[6.8rem]`}>
        <span className="rounded-full bg-tile-peach px-2 py-0.5 font-bold">Queued</span>
        <span className="font-semibold">Studio Lev</span>
        <span className="flex-1" />
        <Cubes colors={[SERIES_COLORS.midori, SERIES_COLORS.berry]} />
        <span className="font-bold">300</span>
      </div>
      {/* The detail card, hanging under the lifted row's units. */}
      <div className="absolute top-[6.4rem] right-32 z-20 w-36 rounded-lg bg-black p-2.5 text-[10px] leading-relaxed text-cream/80 shadow-xl max-md:right-10">
        <p className="mb-1 font-bold text-cream">4 × 30-unit trays</p>
        <p className="flex justify-between"><span>Kir Royale</span><b className="text-cream">120</b></p>
      </div>
      {/* The loader's heap, at rest. */}
      <div className="absolute right-5 bottom-4 h-14 w-[4.4rem] max-md:hidden">
        {[
          { left: 2, bottom: 0, rf: -3, c: SERIES_COLORS.berry },
          { left: 24, bottom: 0, rf: 2, c: SERIES_COLORS.midori },
          { left: 46, bottom: 0, rf: -1, c: SERIES_COLORS.jasmine },
          { left: 12, bottom: 19, rf: -6, c: SERIES_COLORS.royale },
          { left: 35, bottom: 18, rf: 5, c: SERIES_COLORS.sage },
          { left: 24, bottom: 37, rf: -2, c: SERIES_COLORS.berry },
        ].map((cube, i) => (
          <span
            key={i}
            className="jelly-cube absolute h-[19px] w-[19px]"
            style={{ ...cubeColors(cube.c), left: cube.left, bottom: cube.bottom, transform: `rotate(${cube.rf}deg)` }}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * v0.78's picture: the reorganised Orders table in small, drawn from its
 * own new parts — the day in the margin with Today in the accent, the
 * tinted type mark beside a name, the four extras slots lit or faint with
 * a count, and one of the dark labels every mark now opens on hover. No
 * money in it: staff see this page too, and the money half of the change
 * has an admin-only page of its own.
 */
function OrdersTableIllustration() {
  const rows: {
    day?: { wd: string; dt: string; today?: boolean };
    type: { icon: LucideIcon; tint: string };
    name: string;
    guests: number;
    extras: number[];
    lifted?: boolean;
  }[] = [
    { day: { wd: "Today", dt: "19/10", today: true }, type: { icon: Cake, tint: "bg-tile-peach" }, name: "Noa", guests: 60, extras: [1, 0, 0, 1], lifted: true },
    { type: { icon: Briefcase, tint: "bg-tile-lavender" }, name: "Studio Lev", guests: 120, extras: [0, 2, 1, 1] },
    { day: { wd: "Tue", dt: "20/10" }, type: { icon: Briefcase, tint: "bg-tile-lavender" }, name: "Bilduts", guests: 40, extras: [0, 0, 0, 0] },
  ];
  const slots = [Sparkles, HandPlatter, BadgeCheck, Truck];
  return (
    <div aria-hidden className="relative overflow-hidden rounded-2xl bg-band px-4 pt-8 pb-5 text-[11px]">
      {rows.map((row, i) => (
        <div key={i} className={`flex items-center gap-2 ${row.day && i > 0 ? "mt-3" : i > 0 ? "mt-1.5" : ""}`}>
          {/* The day column, written once per day. */}
          <span className={`flex w-11 shrink-0 flex-col leading-[1.1] ${row.day?.today ? "text-accent" : ""}`}>
            {row.day && (
              <>
                <span className={`text-[8px] font-extrabold tracking-[0.14em] uppercase ${row.day.today ? "" : "text-ink-soft"}`}>
                  {row.day.wd}
                </span>
                <span className="font-display text-[13px] font-extrabold">{row.day.dt}</span>
              </>
            )}
          </span>
          <div
            className={`flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-2.5 ${
              row.lifted
                ? "relative z-10 -translate-y-px bg-[#fffdfb] shadow-[0_0_0_1px_#f2e6de,0_12px_24px_-12px_rgb(150_95_65/0.45)]"
                : "bg-card/60"
            }`}
          >
            <span className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] ${row.type.tint}`}>
              <row.type.icon size={11} />
            </span>
            <span className="min-w-0 flex-1 truncate font-bold">{row.name}</span>
            <span className="flex shrink-0 items-center gap-0.5 text-ink-soft max-md:hidden">
              <UserRound size={10} className="opacity-60" />
              {row.guests}
            </span>
            <span className="flex shrink-0 gap-[3px]">
              {slots.map((Icon, at) => (
                <span
                  key={at}
                  className={`relative flex h-[18px] w-[18px] items-center justify-center rounded-[5px] ${
                    row.extras[at] ? "bg-band" : "opacity-25"
                  }`}
                >
                  <Icon size={11} />
                  {/* One of the instant labels, hanging over the lifted
                      row's delivery slot. */}
                  {row.lifted && at === slots.length - 1 && (
                    <span className="absolute bottom-full left-1/2 mb-1.5 -translate-x-1/2 rounded-md bg-black px-2 py-1 text-[10px] whitespace-nowrap text-cream shadow-lg">
                      Delivery
                    </span>
                  )}
                  {row.extras[at] > 1 && (
                    <span className="absolute -top-1 -right-1 min-w-3 rounded-full bg-black px-[2px] text-center text-[7px] leading-3 font-extrabold text-cream">
                      {row.extras[at]}
                    </span>
                  )}
                </span>
              ))}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * v0.79's picture: a few of the app's chips and cubes caught mid-wobble —
 * skewed and squashed the way `wobble` poses them — with the switch's own
 * blob quivering in its black pill, as it does while the mode is on.
 */
/**
 * The laptop half and the phone half side by side: the pieces wobbling
 * around the switch, and a phone being shaken with its own cards caught
 * mid-wobble — so the page says in a picture that the mode is on the phone
 * too, not only in its second paragraph. The poses lean and round the
 * corners rather than skew, the way the real motion does since v0.79.3.
 */
function JellyModeIllustration() {
  const pieces: { label?: string; tint?: string; cube?: (typeof SERIES_COLORS)[keyof typeof SERIES_COLORS]; pose: string; shape?: string }[] = [
    { label: "Queued", tint: "bg-tile-lavender", pose: "rotate(-4deg)", shape: "60% 40% 45% 55% / 70% 55% 45% 30%" },
    { cube: SERIES_COLORS.berry, pose: "rotate(-8deg) translateY(-2px)" },
    { label: "Deposit paid", tint: "bg-tile-peach", pose: "rotate(3deg)", shape: "45% 60% 50% 40% / 55% 70% 30% 45%" },
    { cube: SERIES_COLORS.jasmine, pose: "rotate(7deg) translateY(2px)" },
    { label: "Birthday", tint: "bg-tile-mint", pose: "rotate(-2deg)", shape: "55% 45% 60% 40% / 40% 60% 45% 55%" },
    { cube: SERIES_COLORS.midori, pose: "rotate(-5deg)" },
  ];
  return (
    <div aria-hidden className="relative flex items-center gap-4 overflow-hidden rounded-2xl bg-band px-4 py-6">
      <div className="flex min-w-0 flex-1 flex-col items-center gap-5">
        <div className="flex flex-wrap items-center justify-center gap-3">
          {pieces.map((piece, i) =>
            piece.cube ? (
              <span key={i} className="jelly-cube h-5 w-5" style={{ ...cubeColors(piece.cube), transform: piece.pose }} />
            ) : (
              <span
                key={i}
                className={`px-3 py-1 text-[11px] font-bold text-ink ${piece.tint}`}
                style={{ transform: piece.pose, borderRadius: piece.shape }}
              >
                {piece.label}
              </span>
            ),
          )}
        </div>
        <span className="jelly-switch is-on relative flex h-9 w-12 items-center justify-center rounded-full">
          <WiggleLines />
          <JellyBlob size={20} on />
        </span>
      </div>
      <ShakenPhone />
    </div>
  );
}

/** A phone mid-shake: its frame tilted, motion lines either side, and the
 *  cards on its screen each caught leaning its own way. */
function ShakenPhone() {
  const cards: { chip: string; cube: (typeof SERIES_COLORS)[keyof typeof SERIES_COLORS]; pose: string; shape: string }[] = [
    { chip: "bg-tile-lavender", cube: SERIES_COLORS.berry, pose: "rotate(-5deg) translateX(-1px)", shape: "60% 40% 50% 50% / 70% 50% 50% 30%" },
    { chip: "bg-tile-peach", cube: SERIES_COLORS.jasmine, pose: "rotate(4deg) translateX(2px)", shape: "40% 60% 45% 55% / 50% 70% 30% 50%" },
    { chip: "bg-tile-mint", cube: SERIES_COLORS.midori, pose: "rotate(-3deg)", shape: "55% 45% 60% 40% / 45% 55% 50% 50%" },
  ];
  return (
    <div className="relative shrink-0 px-4">
      <svg viewBox="0 0 120 180" className="jelly-lines absolute inset-0 h-full w-full" fill="none" strokeLinecap="round" strokeWidth="2.2">
        <path d="M12 70 Q4 90 12 110" />
        <path d="M5 60 Q-5 90 5 120" />
        <path d="M108 70 Q116 90 108 110" />
        <path d="M115 60 Q125 90 115 120" />
      </svg>
      <div className="relative h-[172px] w-[88px] rotate-[-9deg] rounded-[20px] bg-black p-[5px] shadow-[0_10px_24px_-10px_rgb(0_0_0/0.45)]">
        <div className="flex h-full flex-col gap-1.5 overflow-hidden rounded-[15px] bg-cream px-1.5 pt-1.5 pb-0">
          <span className="mx-auto mb-0.5 h-[7px] w-7 shrink-0 rounded-full bg-black" />
          {cards.map((card, i) => (
            <div key={i} className="rounded-md border border-line bg-white p-1.5" style={{ transform: card.pose }}>
              <span className="block h-[3px] w-9 rounded-full bg-ink/70" />
              <span className="mt-1 flex items-center gap-1">
                <span className={`h-[6px] w-6 ${card.chip}`} style={{ borderRadius: card.shape }} />
                <span className="jelly-cube h-[7px] w-[7px]" style={cubeColors(card.cube)} />
              </span>
            </div>
          ))}
          <span className="-mx-1.5 mt-auto h-4 shrink-0 bg-black" />
        </div>
      </div>
    </div>
  );
}

/**
 * The prep sheet in one picture: the flavours pane with its bars, a slip of
 * the shopping list with one row to buy, and the jelly cubes the sheet adds
 * up scattered behind — drawn from the page's own pieces.
 */
function PrepSheetIllustration() {
  const flavours: { color: (typeof SERIES_COLORS)[keyof typeof SERIES_COLORS]; name: string; units: number }[] = [
    { color: SERIES_COLORS.midori, name: "Gin & Tonic", units: 240 },
    { color: SERIES_COLORS.berry, name: "Berry", units: 150 },
    { color: SERIES_COLORS.royale, name: "Kir Royale", units: 90 },
  ];
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <Cube color={SERIES_COLORS.jasmine} className="top-3 right-5 size-7 rotate-[14deg]" />
      <Cube color={SERIES_COLORS.berry} className="bottom-3 left-[46%] size-5 rotate-[-10deg] max-md:hidden" />
      {/* The flavours pane. */}
      <div className="absolute top-4 left-5 w-[13.5rem] rounded-xl bg-card p-3 shadow-md max-md:left-4 max-md:w-[10rem]">
        <p className="mb-2 flex items-center justify-between text-[11px] font-bold text-ink">
          Flavours <span className="font-semibold text-ink-soft">next 7 days</span>
        </p>
        {flavours.map((f) => (
          <div key={f.name} className="mb-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold text-ink">
              <span className="flex items-center gap-1.5">
                <span className="jelly-cube h-2.5 w-2.5" style={cubeColors(f.color)} />
                {f.name}
              </span>
              <span className="font-display text-[12px] font-extrabold tabular-nums">{f.units}</span>
            </div>
            <span className="mt-0.5 block h-1 rounded-full bg-ink/[0.06]">
              <span className="block h-full rounded-full bg-ink/70" style={{ width: `${(f.units / 240) * 100}%` }} />
            </span>
          </div>
        ))}
      </div>
      {/* A slip of the shopping list, overlapping the pane. */}
      <div className="absolute right-5 bottom-4 w-[11rem] rotate-[2deg] rounded-xl bg-card p-2.5 text-[10px] shadow-xl max-md:right-3 max-md:w-[8.5rem]">
        <p className="mb-1.5 flex items-center gap-1 font-bold text-ink">
          <ShoppingBasket size={11} /> Shopping list
        </p>
        <p className="flex items-center justify-between py-0.5 text-ink">
          <span className="font-semibold">Vodka</span>
          <span className="rounded-full bg-tile-peach px-1.5 font-extrabold">2 packs</span>
        </p>
        <p className="flex items-center justify-between py-0.5 text-ink">
          <span className="font-semibold">Gelatin</span>
          <span className="font-semibold text-accent">Enough</span>
        </p>
      </div>
    </div>
  );
}

/**
 * A recipe card — one batch, what goes in, what a jelly comes to — beside a
 * slip of the black money panel ending in the two new rows.
 */
function FoodCostIllustration() {
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <Cube color={SERIES_COLORS.midori} className="top-4 right-[44%] size-6 rotate-[-12deg] max-md:hidden" />
      <Cube color={SERIES_COLORS.royale} className="bottom-3 left-4 size-7 rotate-[8deg]" />
      {/* The recipe card. */}
      <div className="absolute top-4 left-5 w-[12.5rem] rounded-xl bg-card p-3 text-[10px] shadow-md max-md:left-4 max-md:w-[9.5rem]">
        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold text-ink">
          <span className="jelly-cube h-3 w-3" style={cubeColors(SERIES_COLORS.midori)} />
          Gin &amp; Tonic
        </p>
        <p className="mb-1 text-ink-soft">One batch makes 30 units:</p>
        <p className="flex justify-between font-semibold text-ink"><span>Vodka</span><span>300 ml</span></p>
        <p className="flex justify-between font-semibold text-ink"><span>Gelatin</span><span>60 g</span></p>
        <p className="flex justify-between font-semibold text-ink"><span>Tonic syrup</span><span>200 ml</span></p>
        <p className="mt-1.5 border-t border-line pt-1.5 text-right font-display text-[12px] font-extrabold text-ink">₪1.30 a jelly</p>
      </div>
      {/* The money panel's last rows. */}
      <div className="absolute right-5 bottom-4 w-[11.5rem] rotate-[-2deg] rounded-xl bg-black p-3 text-[10px] text-cream/75 shadow-xl max-md:right-3 max-md:w-[9rem]">
        <Line label="Total" value="₪2,400" strong />
        <Line label="of which VAT" value="₪366" />
        <div className="my-1.5 border-t border-dashed border-cream/20" />
        <Line label="Ingredients" value="₪312" />
        <Line label="Net left" value="₪1,722" strong />
      </div>
    </div>
  );
}

/** The amber strip, opened, over a glimpse of the orders list. */
function DueSoonIllustration() {
  const rows = [
    { when: "Today", name: "Maya Levi", due: "₪1,800", today: true },
    { when: "Sun 1/11", name: "Noa Cohen", due: "₪650" },
    { when: "Wed 4/11", name: "Studio Lev", due: "₪4,200" },
  ];
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <Cube color={SERIES_COLORS.berry} className="top-3 right-4 size-6 rotate-[16deg]" />
      <Cube color={SERIES_COLORS.jasmine} className="bottom-3 left-3 size-5 rotate-[-8deg]" />
      <div className="absolute inset-x-6 top-5 rounded-xl bg-tile-peach shadow-md max-md:inset-x-4">
        <p className="flex items-center gap-2 px-3 py-2 text-[11px] font-semibold text-ink">
          <BellRing size={12} />
          <span className="flex-1">3 events in the next 7 days still owe <b className="font-display font-extrabold">₪6,650</b></span>
          <span className="text-ink-soft">Hide</span>
        </p>
        <div className="flex flex-col gap-1 px-1.5 pb-1.5">
          {rows.map((r) => (
            <p key={r.name} className="flex items-center gap-3 rounded-lg bg-card/80 px-2.5 py-1.5 text-[11px]">
              <span className={`w-14 font-bold ${r.today ? "text-accent" : "text-ink-soft"}`}>{r.when}</span>
              <span className="flex-1 font-semibold text-ink">{r.name}</span>
              <span className="font-display font-extrabold text-due">{r.due}</span>
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}

/** v0.98: the order form's date line with its new time, and the delivery row. */
function OrderTimesIllustration() {
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <Cube color={SERIES_COLORS.midori} className="top-3 right-4 size-6 rotate-[14deg]" />
      <Cube color={SERIES_COLORS.berry} className="bottom-3 left-3 size-5 rotate-[-10deg]" />
      <div className="absolute inset-x-6 top-5 flex flex-col gap-2.5 rounded-xl bg-card p-3.5 shadow-md max-md:inset-x-4">
        <p className="font-display text-base font-extrabold text-ink">Maya Levi</p>
        <div className="flex items-center gap-2 text-[11px] text-ink">
          <span className="flex items-center gap-1 rounded-md bg-ink/[0.05] px-2 py-1 tabular-nums">
            <CalendarDays size={11} className="text-ink-soft" />
            Thu 3/12
          </span>
          <span className="flex items-center gap-1 rounded-md bg-accent/15 px-2 py-1 font-bold tabular-nums ring-1 ring-accent">
            <Clock size={11} className="text-accent" />
            19:30
          </span>
          <span className="flex min-w-0 items-center gap-1 truncate px-1 text-ink-soft">
            <MapPin size={11} />
            Tel Aviv
          </span>
        </div>
        <div className="flex items-center justify-between border-t border-line pt-2.5 text-[11px]">
          <span className="flex items-center gap-1.5 font-bold text-ink">
            <Truck size={12} />
            Delivery time
          </span>
          <span className="rounded-md bg-accent/15 px-2 py-1 font-bold tabular-nums ring-1 ring-accent">17:00</span>
        </div>
      </div>
    </div>
  );
}

/** v0.97: one day of the "Gems orders" calendar — the van, then the event. */
function CalendarIllustration() {
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <Cube color={SERIES_COLORS.jasmine} className="top-3 left-4 size-5 rotate-[-12deg]" />
      <Cube color={SERIES_COLORS.berry} className="right-4 bottom-3 size-6 rotate-[18deg]" />
      <div className="absolute inset-x-8 top-4 bottom-4 rounded-xl bg-card p-3 shadow-md max-md:inset-x-5">
        <p className="flex items-center justify-between text-[10px] font-bold tracking-wide text-ink-soft uppercase">
          <span>Thu 3 Dec</span>
          <span className="flex items-center gap-1 normal-case">
            <span className="size-2 rounded-full bg-accent" />
            Gems orders
          </span>
        </p>
        <div className="mt-2 grid grid-cols-[2.25rem_1fr] gap-x-2 text-[10px] text-ink-soft tabular-nums">
          {["17:00", "18:00", "19:00", "20:00", "21:00"].map((hour) => (
            <p key={hour} className="col-start-1 h-[1.45rem] leading-none">{hour}</p>
          ))}
          <div className="col-start-2 row-span-5 row-start-1 relative">
            <p className="absolute inset-x-0 top-0 h-[1.45rem] truncate rounded-md bg-ink/80 px-2 py-0.5 text-[10px] font-semibold text-cream">
              🚚 Delivery · Maya Levi
            </p>
            <p className="absolute inset-x-0 top-[3.6rem] h-[3.1rem] rounded-md bg-accent px-2 py-1 text-[10px] font-semibold text-cream">
              🍸 Maya Levi · 120 units
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/** v0.106: a week of seven columns with an order, a van, a task and a market in them. */
function WeekPlanIllustration() {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const blocks = [
    { day: 1, top: 6, h: 22, fill: "bg-white border border-ink/10", label: "Buy" },
    { day: 2, top: 14, h: 32, fill: "bg-white border border-ink/10", label: "Prep" },
    { day: 2, top: 58, h: 14, fill: "bg-tile-mint", label: "Van" },
    { day: 2, top: 74, h: 30, fill: "bg-tile-peach", label: "Maya" },
    { day: 4, top: 30, h: 36, fill: "bg-tile-peach border border-dashed border-ink/50", label: "Quote" },
    { day: 6, top: 60, h: 46, fill: "bg-tile-lavender", label: "Market" },
  ];
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <Cube color={SERIES_COLORS.jasmine} className="top-3 left-3 size-5 rotate-[-12deg]" />
      <Cube color={SERIES_COLORS.midori} className="right-3 bottom-3 size-6 rotate-[16deg]" />
      <div className="absolute inset-x-8 top-4 bottom-4 rounded-xl bg-card p-2.5 shadow-md max-md:inset-x-5">
        <div className="grid grid-cols-7 gap-1 text-center text-[9px] font-bold text-ink-soft">
          {days.map((d, i) => (
            <span key={d} className={i === 2 ? "rounded-full bg-accent text-white" : ""}>
              {d}
            </span>
          ))}
        </div>
        <div className="relative mt-1.5 grid h-[7.25rem] grid-cols-7 gap-1">
          {days.map((d, i) => (
            <div key={d} className={`relative rounded-md ${i === 2 ? "bg-accent/10" : "bg-ink/[0.03]"}`}>
              {blocks
                .filter((b) => b.day === i)
                .map((b) => (
                  <span
                    key={b.label}
                    className={`absolute inset-x-0.5 truncate rounded px-0.5 text-[8px] leading-tight font-semibold text-ink ${b.fill}`}
                    style={{ top: b.top, height: b.h }}
                  >
                    {b.label}
                  </span>
                ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** v0.96: the sign-in card with its new Google button and either-way box. */
function SignInIllustration() {
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <Cube color={SERIES_COLORS.midori} className="top-4 left-5 size-5 rotate-[10deg]" />
      <Cube color={SERIES_COLORS.jasmine} className="right-5 bottom-4 size-6 rotate-[-14deg]" />
      <div className="absolute inset-x-12 top-5 flex flex-col gap-2.5 rounded-xl bg-card p-3.5 shadow-md max-md:inset-x-6">
        <p className="flex items-center justify-center gap-2 rounded-full border border-line bg-white py-1.5 text-[11px] font-semibold text-ink">
          <span className="font-display text-sm font-extrabold">G</span>
          Continue with Google
        </p>
        <p className="flex items-center gap-2 text-[9px] font-semibold text-ink-soft">
          <span className="h-px flex-1 bg-line" />
          or with a password
          <span className="h-px flex-1 bg-line" />
        </p>
        <div>
          <p className="text-[9px] font-semibold text-ink-soft">Username or email</p>
          <p className="mt-0.5 rounded-md border border-accent bg-white px-2 py-1 text-[11px] text-ink">you@gmail.com</p>
        </div>
      </div>
    </div>
  );
}

/** v0.104: an event's setup — the boxes on the table, a deal, and "ready to sell". */
function EventsSetupIllustration() {
  const boxes = [
    { name: "Mix · 9", price: "₪45", color: SERIES_COLORS.berry },
    { name: "Midori · 9", price: "₪45", color: SERIES_COLORS.midori },
  ];
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <Cube color={SERIES_COLORS.jasmine} className="top-3 right-4 size-6 rotate-[14deg]" />
      <Cube color={SERIES_COLORS.berry} className="bottom-3 left-3 size-5 rotate-[-10deg]" />
      <div className="absolute inset-x-6 top-4 flex flex-col gap-2 rounded-xl bg-card p-3 shadow-md max-md:inset-x-4">
        <p className="flex items-center justify-between">
          <span className="font-display text-sm font-extrabold text-ink">Friday market</span>
          <span className="flex items-center gap-1 text-[10px] font-semibold text-ink-soft">
            <CalendarDays size={11} />
            Fri 4/12 · 10:00
          </span>
        </p>
        {boxes.map((b) => (
          <p key={b.name} className="flex items-center gap-2 rounded-lg bg-cream px-2 py-1.5 text-[11px]">
            <span className="jelly-cube size-4" style={cubeColors(b.color)} />
            <span className="flex-1 font-bold text-ink">{b.name}</span>
            <span className="text-ink-soft">brought 40</span>
            <span className="font-display font-extrabold text-ink">{b.price}</span>
          </p>
        ))}
        <p className="flex items-center gap-2">
          <span className="flex items-center gap-1 rounded-full bg-tile-peach px-2 py-0.5 text-[10px] font-bold text-ink">
            <Tag size={10} />3 for ₪120
          </span>
          <span className="flex-1" />
          <span className="rounded-full bg-black px-2.5 py-1 text-[10px] font-bold text-cream">Save — ready to sell</span>
        </p>
      </div>
    </div>
  );
}

/** v0.104: the register's basket beside the card screen it turns into. */
function RegisterIllustration() {
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <Cube color={SERIES_COLORS.midori} className="top-3 left-1/2 size-5 rotate-[-12deg]" />
      <div className="absolute top-3 bottom-0 left-6 flex w-36 flex-col gap-1.5 rounded-t-[20px] border-4 border-b-0 border-black bg-cream p-1.5 max-md:left-3 max-md:w-32">
        <div className="grid grid-cols-2 gap-1">
          {[SERIES_COLORS.berry, SERIES_COLORS.midori].map((color, i) => (
            <span key={i} className={`relative flex h-12 flex-col justify-between rounded-lg border-2 bg-card p-1 ${i === 0 ? "border-black" : "border-line"}`}>
              <Cubes colors={[color, color, color]} />
              <span className="flex justify-between text-[7px] font-bold text-ink">
                ₪45<span className="text-ink-soft">{i === 0 ? "18 left" : "24 left"}</span>
              </span>
              {i === 0 && (
                <span className="absolute top-0.5 right-0.5 flex size-3.5 items-center justify-center rounded-full bg-black text-[7px] font-bold text-cream">2</span>
              )}
            </span>
          ))}
        </div>
        <div className="mt-auto rounded-lg bg-black p-1.5 text-cream">
          <p className="flex justify-between text-[8px] font-bold">
            <span>To pay</span>
            <span className="font-display text-xs font-extrabold">₪90</span>
          </p>
          <p className="mt-1 grid grid-cols-[1fr_2fr] gap-1 text-[7px] font-bold">
            <span className="rounded-full border border-cream/40 py-0.5 text-center">Cash</span>
            <span className="rounded-full bg-cream py-0.5 text-center text-black">Charge ₪90</span>
          </p>
        </div>
      </div>
      <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-lg font-bold text-ink-soft max-md:hidden">→</span>
      <div className="absolute top-3 right-6 bottom-0 flex w-36 flex-col items-center rounded-t-[20px] border-4 border-b-0 border-black bg-black px-2 pt-2 text-cream max-md:right-3 max-md:w-32">
        <p className="text-[7px] font-bold text-cream/75">Scan with your camera to pay</p>
        <p className="font-display text-lg leading-none font-extrabold">₪90</p>
        <span className="mt-1.5 rounded-lg bg-white p-1">
          <FakeQr size={52} />
        </span>
        <p className="mt-1.5 text-[7px] font-bold text-tile-peach">Waiting for the payment…</p>
      </div>
    </div>
  );
}

/** v0.104: the customer's proof beside the seller's list — the same code and colour. */
function SelfServiceIllustration() {
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <Cube color={SERIES_COLORS.berry} className="top-3 right-4 size-5 rotate-[14deg]" />
      <div className="absolute top-4 left-6 w-32 overflow-hidden rounded-xl bg-card shadow-md max-md:left-4">
        <div className="px-2 py-2 text-center text-white" style={{ background: "#8e6bbf" }}>
          <p className="text-[9px] font-bold">Paid ₪45</p>
          <p className="mt-1 flex items-center justify-center gap-1.5 font-display text-base leading-none font-extrabold">
            <span className="rounded-md bg-white px-1.5 py-0.5" style={{ color: "#8e6bbf" }}>K7</span>
            <span className="tabular-nums">14:32:05</span>
          </p>
        </div>
        <p className="px-2 py-1.5 text-[9px] font-bold text-ink">1 × Mix · 9</p>
        <p className="mx-2 mb-2 rounded-full bg-black py-1 text-center text-[8px] font-bold text-cream">Show this screen to the staff</p>
      </div>
      <div className="absolute right-6 bottom-4 w-44 rounded-xl bg-card p-2 shadow-md max-md:right-4 max-md:w-40">
        <p className="flex items-center gap-1 text-[9px] font-bold text-ink">
          <ScanLine size={10} />
          Self-service sales
        </p>
        <p className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-ink/20 p-1">
          <span className="flex h-6 w-7 items-center justify-center rounded-md font-display text-[10px] font-extrabold text-white" style={{ background: "#8e6bbf" }}>K7</span>
          <span className="flex-1 text-[9px] font-bold text-ink">₪45</span>
          <span className="rounded-full bg-black px-1.5 py-0.5 text-[8px] font-bold text-cream">Handed over</span>
        </p>
        <p className="mt-1 flex items-center gap-1.5 rounded-lg bg-cream p-1">
          <span className="flex h-6 w-7 items-center justify-center rounded-md font-display text-[10px] font-extrabold text-white" style={{ background: "#2f8f83" }}>D3</span>
          <span className="flex-1 text-[9px] font-bold text-ink">₪90</span>
          <Check size={10} className="text-accent" />
        </p>
      </div>
    </div>
  );
}

/**
 * A real QR code for the pictures (v0.105.2 — a made-up pattern did not
 * read as one), drawn from the `qrcode` package's module matrix. Each
 * points at the website, so a curious scan lands somewhere sensible.
 */
function FakeQr({ size, value = "https://gem-bites.com" }: { size: number; value?: string }) {
  const { modules } = QRCode.create(value, { errorCorrectionLevel: "L" });
  const n = modules.size;
  return (
    <svg width={size} height={size} viewBox={`-1 -1 ${n + 2} ${n + 2}`} shapeRendering="crispEdges">
      <rect x={-1} y={-1} width={n + 2} height={n + 2} fill="#fff" />
      {Array.from({ length: n * n }, (_, i) =>
        modules.data[i] ? <rect key={i} x={i % n} y={Math.floor(i / n)} width={1} height={1} fill="#2A2520" /> : null,
      )}
    </svg>
  );
}

/** v0.105: the table — boxes with this event's price and count, and the four kinds of deal. */
function EventTableIllustration() {
  const rows = [
    { name: "Mix · 9", color: SERIES_COLORS.berry, price: "45", brought: "40" },
    { name: "Midori · 9", color: SERIES_COLORS.midori, price: "45", brought: "30" },
    { name: "Jasmine · 4", color: SERIES_COLORS.jasmine, price: "25", brought: "50" },
  ];
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <div className="absolute inset-x-6 top-3 flex flex-col gap-1.5 rounded-xl bg-card p-2.5 shadow-md max-md:inset-x-3">
        <p className="grid grid-cols-[1fr_3.5rem_3.5rem] text-[8px] font-bold tracking-wide text-ink-soft uppercase">
          <span>Box</span>
          <span className="text-center">Price</span>
          <span className="text-center">Brought</span>
        </p>
        {rows.map((r) => (
          <p key={r.name} className="grid grid-cols-[1fr_3.5rem_3.5rem] items-center gap-1 text-[10px]">
            <span className="flex items-center gap-1.5 font-bold text-ink">
              <span className="jelly-cube size-3.5" style={cubeColors(r.color)} />
              {r.name}
            </span>
            <span className="rounded-md bg-cream px-1.5 py-0.5 text-center font-bold text-ink">₪{r.price}</span>
            <span className="rounded-md bg-cream px-1.5 py-0.5 text-center font-bold text-ink">{r.brought}</span>
          </p>
        ))}
        <p className="mt-0.5 flex flex-wrap gap-1">
          {["3 for ₪120", "10% from 2", "4th free", "₪40 on Mix"].map((d) => (
            <span key={d} className="flex items-center gap-1 rounded-full bg-tile-peach px-1.5 py-0.5 text-[8px] font-bold text-ink">
              <Tag size={8} />
              {d}
            </span>
          ))}
        </p>
      </div>
    </div>
  );
}

/** v0.105: a printed page of signs beside the On the day card with the register's QR. */
function EventBeforeIllustration() {
  const signs = [
    { name: "Mix · 9", color: SERIES_COLORS.berry },
    { name: "Midori · 9", color: SERIES_COLORS.midori },
    { name: "Jasmine · 4", color: SERIES_COLORS.jasmine },
    { name: "Berry · 4", color: SERIES_COLORS.berry },
  ];
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <div className="absolute top-3 left-6 grid w-40 rotate-[-3deg] grid-cols-2 gap-1 rounded-md bg-white p-1.5 shadow-md max-md:left-3 max-md:w-36">
        {signs.map((sign) => (
          <span key={sign.name} className="flex flex-col items-center gap-0.5 rounded border border-dashed border-line p-1">
            <span className="jelly-cube size-2.5" style={cubeColors(sign.color)} />
            <FakeQr size={30} />
            <span className="text-[6px] font-bold text-ink">{sign.name} · ₪45</span>
          </span>
        ))}
      </div>
      <div className="absolute top-5 right-6 flex w-36 flex-col items-center rounded-xl bg-black p-2 text-cream shadow-md max-md:right-3 max-md:w-32">
        <p className="self-start text-[9px] font-extrabold">On the day</p>
        <p className="self-start text-[7px] text-cream/70">The seller scans this to open the register</p>
        <span className="mt-1.5 rounded-md bg-white p-1">
          <FakeQr size={44} />
        </span>
        <span className="mt-1.5 w-full rounded-full bg-cream py-1 text-center text-[8px] font-bold text-black">Open the register</span>
      </div>
      <span className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black py-1 ps-1 pe-2.5 text-[8px] font-bold text-cream shadow-md">
        <span className="flex size-4 items-center justify-center rounded-full bg-accent">
          <Store size={9} />
        </span>
        Register · Friday market
      </span>
    </div>
  );
}

/** v0.105: the register's self-service strip opened, and the stats it adds up to. */
function EventHandOverIllustration() {
  const bars = [3, 6, 9, 7, 4, 8, 5];
  return (
    <div aria-hidden className="relative h-48 overflow-hidden rounded-2xl bg-band">
      <div className="absolute top-3 left-6 w-44 rounded-xl bg-card p-2 shadow-md max-md:left-3 max-md:w-40">
        <p className="flex items-center gap-1 rounded-lg bg-black px-2 py-1 text-[8px] font-bold text-cream">
          <ScanLine size={9} />
          <span className="flex-1 whitespace-nowrap">Self-service</span>
          <span className="rounded-full bg-tile-peach px-1.5 whitespace-nowrap text-ink">1 to hand over</span>
        </p>
        <p className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-ink/20 p-1">
          <span className="flex h-6 w-7 items-center justify-center rounded-md font-display text-[10px] font-extrabold text-white" style={{ background: "#d9577f" }}>R4</span>
          <span className="flex-1 text-[8px] font-bold text-ink">₪45 · 1 × Mix</span>
          <span className="rounded-full bg-black px-1.5 py-0.5 text-[7px] font-bold text-cream">Handed over</span>
        </p>
        <p className="mt-1 flex items-center gap-1.5 rounded-lg bg-cream p-1">
          <span className="flex h-6 w-7 items-center justify-center rounded-md font-display text-[10px] font-extrabold text-white" style={{ background: "#3f6fb5" }}>T2</span>
          <span className="flex-1 text-[8px] font-bold text-ink">₪90 · 2 × Midori</span>
          <span className="flex items-center gap-0.5 text-[7px] font-bold text-accent">
            <Check size={8} />
            14:32
          </span>
        </p>
      </div>
      <div className="absolute right-6 bottom-3 w-36 rounded-xl bg-card p-2 shadow-md max-md:right-3 max-md:w-32">
        <p className="flex items-center justify-between text-[8px] font-bold text-ink">
          <span className="flex items-center gap-1">
            <ChartColumn size={9} />
            Stats
          </span>
          <span className="font-display text-xs font-extrabold">₪2,340</span>
        </p>
        <p className="mt-1.5 flex h-12 items-end gap-1">
          {bars.map((h, i) => (
            <span key={i} className="flex-1 rounded-t-sm bg-accent" style={{ height: `${h * 10}%` }} />
          ))}
        </p>
        <p className="mt-1 text-[7px] text-ink-soft">52 customers · sales per 15 min</p>
      </div>
    </div>
  );
}

function Cubes({ colors }: { colors: (typeof SERIES_COLORS)[keyof typeof SERIES_COLORS][] }) {
  return (
    <span className="flex gap-[3px]">
      {colors.map((color, i) => (
        <span key={i} className="jelly-cube h-2.5 w-2.5" style={cubeColors(color)} />
      ))}
    </span>
  );
}

/**
 * Every release this account is meant to hear about, again — an icon
 * beside the VAT switch (and a row in the phone's More sheet). The popup
 * shows once on arrival and any way of closing it counts as read, so
 * without this a page skimmed past on a busy morning was gone for good.
 * All of them rather than the arrival popup's three, because this one is
 * asked for.
 */
/**
 * `icon` is the desktop header's sparkle, with its explaining hover card;
 * `sheet` is the same icon in the phone's More sheet, beside the name — on
 * black and with no hover card, since on touch a card opens on the tap the
 * button needs.
 */
export function WhatsNewButton({ variant = "icon" }: { variant?: "icon" | "sheet" }) {
  const role = useRole();
  const [open, setOpen] = useState(false);
  const announcements = announcementsFor(role);
  if (announcements.length === 0) return null;
  return (
    <>
      {variant === "sheet" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="What's new: see every release again"
          className="press flex h-10 w-10 items-center justify-center rounded-full opacity-75 transition hover:bg-cream/10 hover:opacity-100"
        >
          <Sparkles size={18} />
        </button>
      ) : (
        // Says what it is the moment the pointer arrives — a bare sparkle
        // is not self-explanatory, and the browser's own `title` tooltip
        // takes a second to appear and is gone by the time it is read.
        <SwitchExplainer title="What's new" body="See every release again, with what changed in each.">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="What's new: see every release again"
            className="press flex h-8 w-8 items-center justify-center rounded-full text-ink-soft transition hover:bg-black/5 hover:text-ink"
          >
            <Sparkles size={15} />
          </button>
        </SwitchExplainer>
      )}
      {open && <WhatsNew announcements={announcements} replay onClose={() => setOpen(false)} />}
    </>
  );
}
