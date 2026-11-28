import type { Role } from "./roles";

/**
 * The releases being announced, each shown once to each person on their
 * next visit (see `WhatsNew` and `getSeenAnnouncements` and `unseenFor`).
 *
 * Client-safe: plain data, read by the server to decide what to show and
 * by the popup to draw it.
 *
 * **To announce the next release, put a new entry at the top of
 * `ANNOUNCEMENTS` with a new `id`.** Dismissals are recorded per id, so a
 * new one is unseen by everybody. Somebody who missed a release — away for
 * a week, or the release before was not for their role — gets every one
 * they have not seen in a single popup, a page each, newest first.
 */
/**
 * The pictures and the item marks a page can name, each stated once.
 * `WhatsNew` maps both with a `Record` over these, so a key added here and
 * not drawn there is a type error rather than a page silently wearing the
 * wrong picture or no mark.
 */
export type AnnouncementArt =
  | "paid-by"
  | "refresh"
  | "orders-table"
  | "jelly-mode"
  | "prep-sheet"
  | "food-cost"
  | "due-soon"
  | "sign-in"
  | "calendar"
  | "order-times"
  | "events-setup"
  | "register"
  | "self-service";

export type ItemIcon =
  | "amount"
  | "card"
  | "filter"
  | "palette"
  | "lift"
  | "hover"
  | "jelly"
  | "day"
  | "columns"
  | "extras"
  | "select"
  | "basket"
  | "print"
  | "recipe"
  | "bell"
  | "clock"
  | "login"
  | "mail"
  | "sync"
  | "store"
  | "deal"
  | "cash"
  | "qr"
  | "handover"
  | "stats";

export interface Announcement {
  id: string;
  /**
   * The day it went out, as YYYY-MM-DD. A login created after this day was
   * never shown the old way, so it is not told what changed — see
   * `getSeenAnnouncements`.
   */
  released: string;
  /** Who it is for — a release about money is admin-only, since a staff login never sees money. */
  audience: Role[];
  /** Which picture heads it — see `WhatsNew`. */
  art: AnnouncementArt;
  /** This release's page heading. The popup itself is always titled "What's new". */
  title: string;
  lede: string;
  items: {
    icon: ItemIcon;
    title: string;
    text: string;
  }[];
}

/**
 * The event-sales pages, also the Events screens' help (`EventsHelp`): the
 * same three pages are announced once on arrival and can be opened again
 * from a "How it works" button wherever they apply. Ids are exported so
 * those buttons name the pages they open.
 */
export const EVENTS_HELP = {
  setup: "v0.104-events-setup",
  register: "v0.104-events-register",
  selfService: "v0.104-events-self-service",
} as const;

export const ANNOUNCEMENTS: Announcement[] = [
  /*
   * v0.100-v0.104 — selling at events, announced together once the whole
   * of it worked end to end (v0.104.12). Admins only: events, the register
   * and the money are theirs. Each page says how to work the thing, not
   * only that it exists, since the same pages are the Events screens' help.
   */
  {
    id: EVENTS_HELP.setup,
    released: "2026-11-28",
    audience: ["admin"],
    art: "events-setup",
    title: "Sell at markets and pop-ups",
    lede: "Set an event up once — what's on the table, the prices and the deals — then sell from your phone on the day.",
    items: [
      {
        icon: "store",
        title: "Set one up",
        text: "Events → New event. The name, date and hours, the place and who sells — then how customers pay: at the register, by themselves, or both.",
      },
      {
        icon: "basket",
        title: "What's on the table",
        text: "Pick your saved presets as the boxes you sell, with this event's price and how many you bring. Stock counts down as you sell.",
      },
      {
        icon: "deal",
        title: "Deals",
        text: "A bundle, a percent off, every Nth box free or a special price. The one that saves the customer most applies — never two at once.",
      },
      {
        icon: "bell",
        title: "Ready to sell",
        text: "The side column ticks itself off as you fill it in. Press Save — ready to sell, and the register and the shop open.",
      },
    ],
  },
  {
    id: EVENTS_HELP.register,
    released: "2026-11-28",
    audience: ["admin"],
    art: "register",
    title: "The register",
    lede: "The seller's phone at the stall: tap the boxes, take the money, next customer.",
    items: [
      {
        icon: "store",
        title: "Open it",
        text: "On the event's page, On the day → Open the register, or scan its QR with the seller's phone. While an event sells today, a floating Register button is on every page.",
      },
      {
        icon: "cash",
        title: "Cash",
        text: "Tap the boxes, then Cash. The sale is recorded there and then.",
      },
      {
        icon: "card",
        title: "Card",
        text: "Tap Charge and turn the phone round: the customer scans the QR and pays on their own phone. The register turns green by itself once SUMIT confirms.",
      },
      {
        icon: "stats",
        title: "How it went",
        text: "Events → Stats beside an event: customers, takings, the busiest quarter-hours and what sold. Takings count in the Dashboard and the Biz Plan too.",
      },
    ],
  },
  {
    id: EVENTS_HELP.selfService,
    released: "2026-11-28",
    audience: ["admin"],
    art: "self-service",
    title: "Customers pay by themselves",
    lede: "Put a QR sign on the table. Customers fill a basket and pay on their phone, then show you the proof.",
    items: [
      {
        icon: "print",
        title: "Print the signs",
        text: "On the event's page, Print signs — one per box or one for the stall, in Hebrew and English.",
      },
      {
        icon: "qr",
        title: "The customer pays",
        text: "They scan, add boxes and pay by card. Their phone then shows a coloured code and a clock that ticks — a screenshot can't fake the clock.",
      },
      {
        icon: "handover",
        title: "You hand over",
        text: "On the register, Self-service sales lists every paid one with the same code and colour. Check it matches, give the boxes, press Handed over — their screen moves on by itself.",
      },
    ],
  },
  /*
   * v0.99 — payment links, admins only (the money is theirs). Reuses the
   * paid-by picture: it is the same corner of the order, the payment.
   */
  {
    id: "v0.99-payment-links",
    released: "2026-11-27",
    audience: ["admin"],
    art: "paid-by",
    title: "Send a payment link",
    lede: "Ask a customer for the deposit, the balance or the whole order, and they pay by card on their phone through SUMIT.",
    items: [
      {
        icon: "amount",
        title: "Where it is",
        text: "Open an order → Payment link, under Still due. Pick Deposit (half, unless you change it), Balance or Whole order, then Create link.",
      },
      {
        icon: "card",
        title: "Send it",
        text: "WhatsApp and email open with a message ready to go. With the customer in front of you, they can scan the QR code instead.",
      },
      {
        icon: "bell",
        title: "It marks itself paid",
        text: "Once they pay, the order's deposit, payment status and Paid by update on their own, and SUMIT sends the receipt. If they paid and closed the page, press the ↻ beside the link.",
      },
    ],
  },
  /*
   * v0.95-v0.98, shipped together. Times are for everybody — the kitchen
   * reads them on the prep sheet and a staff login can set them — and so
   * is signing in. The calendar is an admin's: only an admin can reach
   * Settings to connect one. Each page says how to set the thing up, not
   * only that it exists, because two of the three do nothing until
   * somebody does. Newest first.
   */
  {
    id: "v0.98-order-times",
    released: "2026-11-23",
    audience: ["admin", "staff"],
    art: "order-times",
    title: "When it starts, when the van goes",
    lede: "Every order can now say what time the event starts and, if it's delivered, what time the delivery is due.",
    items: [
      {
        icon: "clock",
        title: "Start time, beside the date",
        text: "Open an order — the time sits right after the date. On a phone, tap the clock next to the date. Leave it empty if nobody knows yet.",
      },
      {
        icon: "extras",
        title: "Delivery time, under Delivery",
        text: "On the Event tab, pick where it's going and a Delivery time row appears. Choosing None clears it.",
      },
      {
        icon: "print",
        title: "The prep sheet follows the clock",
        text: "Each day is now in the order the kitchen works it: by the delivery time, else the start time. Orders with no time come last.",
      },
    ],
  },
  {
    id: "v0.97-calendar",
    released: "2026-11-23",
    audience: ["admin"],
    art: "calendar",
    title: "Your orders in Google Calendar",
    lede: "Connect your Google Calendar once, and every order appears in it — and stays up to date by itself.",
    items: [
      {
        icon: "sync",
        title: "How to connect",
        text: "Settings → Team → Your Google Calendar → Connect, then choose your Google account and allow access. Each of you connects your own.",
      },
      {
        icon: "day",
        title: "What appears",
        text: "A calendar called Gems orders: 🍸 for each event, at its start time (all day if it has none), and 🚚 for a delivery with a time. Quotes look outlined. No prices are sent.",
      },
      {
        icon: "clock",
        title: "Always current",
        text: "Change or delete an order and your calendar follows within seconds. Sync now is there if you want to be sure; Disconnect removes the Gems calendar.",
      },
    ],
  },
  {
    id: "v0.96-sign-in",
    released: "2026-11-23",
    audience: ["admin", "staff"],
    art: "sign-in",
    title: "Signing in, the easy way",
    lede: "You can sign in with your email address instead of your username — or skip the password and use Google.",
    items: [
      {
        icon: "mail",
        title: "Username or email",
        text: "The sign-in box takes either. Capitals and a phone's auto-correct no longer matter.",
      },
      {
        icon: "login",
        title: "Continue with Google",
        text: "One tap on the sign-in page, then pick your Google account. It works for any address saved on your account.",
      },
      {
        icon: "select",
        title: "Setting it up",
        text: "An admin adds each person's email in Settings → Team (\u201cAdd email\u201d under their name). Without one, Google sign-in says the account isn't linked.",
      },
    ],
  },
  /*
   * v0.91-v0.93. The prep sheet is for everybody — it carries no money and
   * the kitchen is who uses it — so its shopping list is described here
   * too. What a jelly costs and who still owes are money, so they are an
   * admin's pages of their own. Newest first, like everything here.
   *
   * `released` is the day these reach main, not the day they were written:
   * a login created in between used the app without them and must still be
   * told. **Move it to the ship day if they ship later.**
   */
  {
    id: "v0.93-due-soon",
    released: "2026-10-31",
    audience: ["admin"],
    art: "due-soon",
    title: "Who still owes before the event",
    lede: "Events in the next 7 days that haven't been paid in full now say so, on the Orders page and the Dashboard.",
    items: [
      {
        icon: "bell",
        title: "One line, when it matters",
        text: "It shows only when something is owed, and opens into the orders it means — tap one to open it.",
      },
      {
        icon: "filter",
        title: "Not hidden by the filters",
        text: "It looks at every booked order, whatever the filters are set to — set aside while you search or use the calendar. Quotes and paid orders are never chased.",
      },
    ],
  },
  {
    id: "v0.92-food-cost",
    released: "2026-10-31",
    audience: ["admin"],
    art: "food-cost",
    title: "What a jelly costs to make",
    lede: "Add your ingredients and a recipe per flavour, and every order shows what its jelly costs and what is left after it.",
    items: [
      {
        icon: "amount",
        title: "Ingredients, by the pack",
        text: "Type them as the receipt says — a 700 ml bottle for ₪70. Settings → Flavors.",
      },
      {
        icon: "recipe",
        title: "A recipe per flavour",
        text: "What one batch makes and takes. The cost of one jelly is worked out as you type.",
      },
      {
        icon: "card",
        title: "In every order",
        text: "The money panel ends with Ingredients and what is left after them, before VAT. Units with no recipe are counted, never guessed.",
      },
    ],
  },
  {
    id: "v0.91-prep-sheet",
    released: "2026-10-31",
    audience: ["admin", "staff"],
    art: "prep-sheet",
    title: "The prep sheet",
    lede: "One page that adds up what the coming days' orders need: how much of each flavour, which trays, what the events need, and what to buy.",
    items: [
      {
        icon: "jelly",
        title: "How much of each flavour",
        text: "Units per flavour for today, 3, 7 or 14 days, largest first — and how many still have no flavour decided.",
      },
      {
        icon: "day",
        title: "Day by day",
        text: "Under the totals, the same orders by day: every package, its split, the extras and the note.",
      },
      {
        icon: "basket",
        title: "A shopping list",
        text: "Once ingredients and recipes are set up in Settings → Flavors: what these orders take against what's on the shelf, and how many packs to buy. Tap a count to update it.",
      },
      {
        icon: "print",
        title: "Find it, print it",
        text: "Prep sheet on the Orders page (Prep on a phone). It prints as a clean sheet for the kitchen.",
      },
    ],
  },
  // v0.79: jelly mode, for everyone — a toy, so worded as one. Re-announced
  // in v0.79.7 under a new id (it was "v0.79-jelly-mode") so the picture
  // with the phone reaches everyone who had already closed the first one;
  // renamed rather than duplicated, so a replay lists it once.
  {
    id: "v0.79.7-jelly-mode",
    released: "2026-10-19",
    audience: ["admin", "staff"],
    art: "jelly-mode",
    title: "Jelly mode",
    lede: "The little jelly blob beside the sparkle switches on jelly mode: the app's cubes, chips, buttons and icons wobble like the real thing — on a laptop and on your phone.",
    items: [
      {
        icon: "hover",
        title: "On a laptop",
        text: "Move the mouse past them and they wobble, harder and wider the faster you go — sweep it hard and the whole page shakes.",
      },
      {
        icon: "jelly",
        title: "On a phone",
        text: "Shake it, swing it or turn it and the chips, buttons and icons wobble and slowly settle. Find it in More (or the bottom bar).",
      },
      {
        icon: "lift",
        title: "Never in the way",
        text: "It holds still while a popup is open or you’re typing, and it’s off again next visit.",
      },
    ],
  },
  /*
   * v0.78, the admin half: the money columns and the tick boxes, neither of
   * which a staff account has — so it is a page of its own rather than
   * items on the shared one that would describe things they cannot see.
   */
  {
    id: "v0.78-orders-money",
    released: "2026-10-19",
    audience: ["admin"],
    art: "paid-by",
    title: "Still due, and paid by in the badge",
    lede: "The money end of each order now says what still has to be collected, and how it was paid sits inside the payment badge.",
    items: [
      {
        icon: "amount",
        title: "Still due",
        text: "Replaces the Deposit column: what is left to collect, in amber, or “Paid” in green once it’s settled.",
      },
      {
        icon: "card",
        title: "Paid by, inside the badge",
        text: "The payment badge shows how it was paid as an icon. Click it to change the status or the method in one list.",
      },
      {
        icon: "select",
        title: "Select inside the row",
        text: "The tick box is the first thing in each row, and every box stays showing once you’ve ticked one.",
      },
    ],
  },
  /*
   * v0.78: the Orders list reorganised, for everyone. Worded without money,
   * like v0.74's, because a staff login gets the same table less its money
   * columns — so it says nothing about Still due or the payment badge.
   */
  {
    id: "v0.78-orders-table",
    released: "2026-10-19",
    audience: ["admin", "staff"],
    art: "orders-table",
    title: "The orders list, reorganised",
    lede: "Each order now reads left to right in the same order every time: when, the order, what to make — so one row is quicker to read and two are easier to compare.",
    items: [
      {
        icon: "day",
        title: "The day in the margin",
        text: "The date sits in its own column, once per day, with today in green. The list no longer stops for a heading.",
      },
      {
        icon: "extras",
        title: "Extras at a glance",
        text: "Display, waitresses, kosher and delivery are one column of marks — lit when the order has it, with a count when there’s more than one.",
      },
      {
        icon: "hover",
        title: "Every mark explains itself",
        text: "Point at any icon, figure or badge and a label says what it means, straight away.",
      },
    ],
  },
  /*
   * v0.74: the new look, for everyone. Worded without money on purpose — a
   * staff login sees this one too, and "hover the amount" would describe a
   * column they have not got.
   */
  {
    id: "v0.74-refresh",
    released: "2026-10-18",
    audience: ["admin", "staff"],
    art: "refresh",
    title: "A new look",
    lede: "A fresh coat of jelly: Jimgem has a new look — warmer, calmer and quicker to read, with more of what you need on one screen.",
    items: [
      {
        icon: "palette",
        title: "Warmer and easier on the eye",
        text: "A softer cream, a new typeface and slimmer figures, so the lists get the room.",
      },
      {
        icon: "lift",
        title: "Rows that lift",
        text: "The row under your pointer rises out of the list instead of turning black, and more of them fit on screen.",
      },
      {
        icon: "hover",
        title: "The detail is a hover away",
        text: "Point at a figure, a status or a row of flavour cubes to see what’s behind it.",
      },
      {
        icon: "jelly",
        title: "Jelly while you wait",
        text: "Pages load with a little heap of jelly, and an empty list now tells you why — with the button that fixes it.",
      },
    ],
  },
  // v0.71: the money one, so admins only.
  {
    id: "v0.71-paid-by",
    released: "2026-10-18",
    audience: ["admin"],
    art: "paid-by",
    title: "Paid by, and the whole amount",
    lede: "Every order's money now tells the whole story — and remembers how it was paid.",
    items: [
      {
        icon: "amount",
        title: "Amount is the whole order",
        text: "Jelly, delivery, display, waitressing and kosher, less any discount, VAT in. Hover it for the breakdown.",
      },
      {
        icon: "card",
        title: "Paid by",
        text: "Cash, credit card or bank transfer — set it in the table's new column or in the order form. Edit the list in Settings → Lists.",
      },
      {
        icon: "filter",
        title: "Filter by how they paid",
        text: "A new Paid by filter beside Payment, including the orders nobody has marked yet.",
      },
    ],
  },
];

/** The announcements `role` is meant to see, newest first. */
export function announcementsFor(role: Role): Announcement[] {
  return ANNOUNCEMENTS.filter((announcement) => announcement.audience.includes(role));
}

/**
 * What closing the popup records, given the ids it showed: everything for
 * this role from the newest shown onwards. That covers the pages on screen
 * *and* the older ones `MAX_ANNOUNCEMENT_PAGES` cut off — recording only
 * the shown ones would leave those unseen, and they would open the popup
 * again on the next visit as exactly the changelog the cap exists to
 * drop. Starting from the newest *shown* rather than the newest of all is
 * what keeps a release deployed while the popup sat open from being
 * marked read unseen.
 *
 * Null when an id is not one this role could have been shown — a staff
 * login dismissing an admin-only release, or an id that no longer exists.
 */
export function dismissalFor(role: Role, shown: string[]): string[] | null {
  const forRole = announcementsFor(role);
  const positions = shown.map((id) => forRole.findIndex((announcement) => announcement.id === id));
  if (positions.length === 0 || positions.some((position) => position < 0)) return null;
  return forRole.slice(Math.min(...positions)).map((announcement) => announcement.id);
}

/**
 * At most this many pages in one popup. A login created today has seen
 * none of them, and a tour of every release since the spring is a
 * changelog rather than news; the oldest fall off the end.
 */
export const MAX_ANNOUNCEMENT_PAGES = 3;

/**
 * What the arrival popup shows `role`, given the ids already dismissed:
 * the ones not seen yet, newest first and at most `MAX_ANNOUNCEMENT_PAGES`.
 */
export function unseenFor(role: Role, seen: Set<string>): Announcement[] {
  return announcementsFor(role)
    .filter((announcement) => !seen.has(announcement.id))
    .slice(0, MAX_ANNOUNCEMENT_PAGES);
}
