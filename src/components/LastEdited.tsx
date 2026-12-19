import { israelTodayIso, shiftIsoDay } from "@/lib/israelTime";

/**
 * When this row last changed, and who changed it.
 *
 * The quietest line in the popup, at the bottom of it: with two people
 * working the same dashboard this answers "did you touch this?" without
 * anyone having to ask — but it is never what the popup is for, so it sits
 * below the work and reads at half strength.
 *
 * Deliberately not a full timestamp for something changed minutes ago:
 * "today at 14:32" is what a person means, and a date they would have to
 * decode is worse than one they can read.
 */
export function LastEdited({ at, by }: { at: string; by: string }) {
  const when = whenText(at);
  if (!when) return null;

  return (
    // On the save row rather than on a line of its own: it is a caption,
    // and a caption should not make a popup taller — that row already
    // reserves the height. Where it sits in the row is the row's business,
    // so no margin of its own: it renders nothing for an unstamped row,
    // and a spacer that disappeared with it would move the buttons.
    /*
      `shrink-0 whitespace-nowrap` is what keeps this one line.

      Every save row it sits in is a flex row, and a text node's automatic
      minimum width is its longest *word* — so in a crowded row this
      compressed to about 30px and stacked eight lines high, which is what
      the expense form did on a phone once it gained a Delete button. Held
      to one line it moves to a line of its own instead, in the rows that
      wrap; all three of them do below the breakpoint.

      Here rather than at each call site, because it is a property of this
      caption rather than of any one row, and the next form to grow a
      button would otherwise hit it again.
    */
    <p className="shrink-0 text-[11px] whitespace-nowrap text-ink-soft">
      Last edited {when}
      {by ? ` by ${by}` : ""}
    </p>
  );
}

/**
 * When something happened, as a person would say it.
 *
 * Exported because it is the app's one answer to that: the Settings
 * panes that list backups and recent changes ask the same question about
 * the same kind of stamp, and a bare `Intl` format there would print
 * "25 Aug, 14:32" for something that happened ten minutes ago while the
 * popup for that very row says "today at 14:32".
 *
 * Null for a stamp that cannot be read, rather than "Invalid Date": a row
 * from before this was recorded should say nothing at all.
 */
export function whenText(at: string): string | null {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;

  // Every day here is Israel's (v0.107): a Settings pane is drawn on a
  // server running in UTC, which called a 01:00 edit "yesterday at 23:00".
  const time = CLOCK.format(date);
  const day = israelTodayIso(date);
  const today = israelTodayIso();
  if (day === today) return `today at ${time}`;
  if (day === shiftIsoDay(today, -1)) return `yesterday at ${time}`;

  // Past that, the date itself — with the year only when it isn't this
  // one, which is the same rule the rest of the app follows.
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return `${(sameYear ? DAY : DAY_WITH_YEAR).format(date)} at ${time}`;
}

/*
 * Built once. `Intl` formatters are the costly part of this function, and
 * the popup it sits in re-renders on every keystroke.
 */
/** The date alone, for a caption that is about a day rather than a moment. */
export function dayText(at: string): string | null {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  return (israelTodayIso(date).slice(0, 4) === israelTodayIso().slice(0, 4) ? DAY : DAY_WITH_YEAR).format(date);
}

const ZONE = "Asia/Jerusalem";
const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: ZONE });
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: ZONE });
const DAY_WITH_YEAR = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: ZONE,
});
