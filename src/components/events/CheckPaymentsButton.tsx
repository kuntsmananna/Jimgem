"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { JellyHop } from "@/components/JellyLoader";
import { sendWrite } from "@/components/saveError";

/**
 * "Check card payments" (v0.105.3): the nightly check, run now — for a
 * card sale whose customer paid but whose register never turned green.
 * Says what it found, so "nothing open" is an answer too.
 */
export function CheckPaymentsButton() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const check = async () => {
    setBusy(true);
    setResult(null);
    const { response, error } = await sendWrite("check", "/api/payment-links/reconcile", { method: "POST" });
    setBusy(false);
    if (error || !response) {
      setResult(error ?? "The check failed.");
      return;
    }
    const { open, paid } = (await response.json()) as { open: number; paid: number };
    setResult(
      open === 0
        ? "No card payments are waiting — nothing to check."
        : paid > 0
          ? `Found ${paid} paid of ${open} waiting — recorded now.`
          : `${open} still waiting, none paid yet.`,
    );
  };

  return (
    <div className="mt-2 text-center">
      <button
        type="button"
        onClick={check}
        disabled={busy}
        className="press mx-auto inline-flex h-9 items-center gap-1.5 rounded-full border border-cream/30 px-3.5 text-sm font-bold text-cream disabled:opacity-60"
      >
        {busy ? <JellyHop /> : <RefreshCw size={14} aria-hidden />}
        Check card payments
      </button>
      {result && (
        <p className="mt-1.5 text-xs text-cream/80" role="status">
          {result}
        </p>
      )}
    </div>
  );
}
