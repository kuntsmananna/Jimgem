"use client";

import { usePoll } from "@/components/usePoll";
import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { JellyHop } from "@/components/JellyLoader";

/**
 * The proof screen's live clock (v0.102): a screenshot of a paid screen
 * shows a frozen time, so a clock that ticks is what tells the staff it
 * is the real page. Seconds included for the same reason.
 */
export function LiveClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="tabular-nums" suppressHydrationWarning>
      {now ? now.toLocaleTimeString("en-GB", { hour12: false }) : "--:--:--"}
    </span>
  );
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/**
 * Whether the boxes have been handed over, as the customer's proof screen
 * shows it (v0.104.11). The seller marks it on the register — the button
 * that used to sit here could be pressed by the customer — so this screen
 * only says "show this to the staff" and asks our database every few
 * seconds, moving on once it is marked. A screen shown again reads as
 * collected, which is what stops it being used twice.
 */
export function HandOverStatus({
  token,
  handedAt,
  waitingLabel,
  note,
  doneLabel,
  onHanded,
}: {
  token: string;
  handedAt: string | null;
  waitingLabel: string;
  note: string;
  /** With `{time}` where the time goes — a function cannot cross from the server. */
  doneLabel: string;
  /** Called once it is marked — the proof then gives way to the thank-you. */
  onHanded?: () => void;
}) {
  const [at, setAt] = useState(handedAt);
  // Every 3s while a hand-over is likely, every 30s after ten minutes,
  // and not at all after two hours: a screen left open in a pocket
  // should not ask our server for ever. Reopening the page starts again.
  const startedAt = useRef(0);
  const ticks = useRef(0);
  usePoll(at ? null : token, 3000, async ({ stop, live }) => {
    if (startedAt.current === 0) startedAt.current = Date.now();
    ticks.current += 1;
    const elapsed = Date.now() - startedAt.current;
    if (elapsed > 2 * 60 * 60_000) return stop();
    if (elapsed > 10 * 60_000 && ticks.current % 10 !== 0) return;
    const response = await fetch(`/pay/${token}/handed`, { cache: "no-store" });
    if (!response.ok) return;
    const body = (await response.json()) as { handedAt?: string | null };
    if (live() && body.handedAt) {
      stop();
      setAt(body.handedAt);
      onHanded?.();
    }
  });

  if (at) {
    return (
      <p className="motion-pop mt-4 flex h-14 items-center justify-center gap-2 rounded-full bg-band text-[17px] font-bold">
        <Check size={18} strokeWidth={2.5} aria-hidden />
        {doneLabel.replace("{time}", timeOf(at))}
      </p>
    );
  }
  return (
    <>
      <p className="mt-4 flex h-14 w-full items-center justify-center gap-2.5 rounded-full bg-black text-[17px] font-bold text-cream">
        <JellyHop size={6} label={waitingLabel} />
        {waitingLabel}
      </p>
      <p className="mt-2 text-center text-xs leading-relaxed text-ink-soft">{note}</p>
    </>
  );
}
