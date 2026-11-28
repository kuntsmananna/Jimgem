/**
 * The card a customer page's content sits in. Its own module so the
 * client-side proof view can draw the card itself (see PayShell's `bare`)
 * without importing PayShell, which reads cookies on the server.
 */
export const PAY_CARD_CLASS =
  "motion-rise mt-6 w-full max-w-sm rounded-[24px] border border-line bg-card p-6 shadow-[0_18px_40px_-28px_rgb(60_30_10/0.45)]";
