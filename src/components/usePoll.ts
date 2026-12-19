"use client";

import { useEffect, useRef } from "react";

/**
 * Asks something every `everyMs` while `key` is not null — the register
 * waiting for a card payment, the seller's list of self-service sales, the
 * customer's proof screen waiting for the hand-over.
 *
 * Three loops were written by hand and drifted (v0.107): one restarted
 * its timer on every render, one let two ticks overlap and act twice, one
 * never stopped. The rules they each needed are here once:
 *
 * - **One tick at a time.** A slow answer is waited for, not raced.
 * - **Not while the page is hidden.** A phone in a pocket asks nothing.
 * - **The latest `tick`, always.** It is read through a ref, so a caller
 *   can pass an inline function without restarting the timer each render.
 * - **Stops for good** when `tick` calls `stop`, or when `key` changes or
 *   the component goes; nothing a stopped poll fetches is acted on.
 *
 * `tick` gets `live()`, to check after each `await` that the answer is
 * still wanted before acting on it.
 */
export function usePoll(
  key: string | number | null,
  everyMs: number,
  tick: (control: { stop: () => void; live: () => boolean }) => Promise<void> | void,
  options: { immediate?: boolean } = {},
) {
  const latest = useRef(tick);
  useEffect(() => {
    latest.current = tick;
  });
  const immediate = options.immediate ?? false;

  useEffect(() => {
    if (key === null) return;
    let live = true;
    let busy = false;
    const control = {
      stop: () => {
        live = false;
        clearInterval(timer);
      },
      live: () => live,
    };
    const run = async () => {
      if (!live || busy || document.visibilityState === "hidden") return;
      busy = true;
      try {
        await latest.current(control);
      } catch {
        // A dropped connection at a market is ordinary; the next tick retries.
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(run, everyMs);
    if (immediate) void run();
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [key, everyMs, immediate]);
}
