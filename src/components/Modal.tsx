"use client";

import { createContext, useContext, useRef, useState, useId } from "react";
import { createPortal } from "react-dom";
import { useOverlayDismiss } from "./useOverlayDismiss";
import { BAND_CLASS } from "./Pane";
import { useDialogFocus } from "./useDialogFocus";

/**
 * The empty middle of the modal's title row, offered to whatever is
 * inside the modal.
 *
 * Held as state rather than a ref so a consumer re-renders once the slot
 * exists — a ref would still be null on the first pass and the portal
 * would never mount.
 */
const HeaderSlot = createContext<HTMLElement | null>(null);

/**
 * The title row's centre, for a control that belongs beside the title
 * rather than below it — the order form's tabs, which cost a whole row of
 * their own inside an already tall dialog.
 *
 * Null when the content isn't in a `Modal` at all, so callers must have a
 * sensible inline fallback rather than assuming the slot is there.
 */
export function useModalHeaderSlot(): HTMLElement | null {
  return useContext(HeaderSlot);
}

/**
 * The dialog's own scrolling box, for content that needs to move it — the
 * "what's new" popup going back to the top on each page turn. Stated by
 * the modal rather than found by walking up the DOM, which could not tell
 * this box from the locked page behind it once the dialog stopped
 * overflowing. On a phone a `wide` dialog does not scroll itself (its
 * children do), and scrolling it is then a harmless no-op.
 */
const ScrollBox = createContext<HTMLElement | null>(null);

export function useModalScroller(): HTMLElement | null {
  return useContext(ScrollBox);
}

export function Modal({
  title,
  icon,
  onClose,
  children,
  wide = false,
  privateTitle = false,
}: {
  title: string;
  /** The title is a client's name, which hide mode blurs. */
  privateTitle?: boolean;
  /**
   * What kind of popup this is, as a mark before the title.
   *
   * Two popups can be open at once — a client card over an order form —
   * and both are a band with a name on it. The icon is what tells them
   * apart at a glance, before the name has been read.
   */
  icon?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  useOverlayDismiss(onClose);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const trapTab = useDialogFocus(box);
  const titleId = useId();

  /*
    Below the breakpoint a wide dialog stops being a dialog and becomes
    the screen. `wide` is the condition because it is already the mark of
    a popup that needs most of a laptop: `min(80vw,1400px)` resolves to
    312px on a 390px phone, so it "fits" while holding a form laid out at
    1400. A narrow one is `max-w-lg` and is a card either way — the
    expense form and the client card stay centred until their own stages
    say otherwise.

    Three strings because the change is structural rather than cosmetic:
    the box becomes a flex column, the band is re-hung to the smaller
    padding, and the children get the height to lay themselves out in.
  */
  const phoneBox = wide
    ? "max-md:flex max-md:h-dvh max-md:max-h-none max-md:max-w-none max-md:flex-col max-md:overflow-hidden max-md:rounded-none max-md:border-0 max-md:p-4"
    : "";
  const phoneBand = wide
    ? "max-md:-mx-4 max-md:-mt-4 max-md:mb-3 max-md:shrink-0 max-md:rounded-none max-md:px-4 max-md:py-3"
    : "";
  const phoneBody = wide ? "max-md:flex max-md:min-h-0 max-md:flex-1 max-md:flex-col" : "";

  const pressedVeil = useRef(false);
  return createPortal(
    <div
      /* Full-bleed on a phone: the dialog *is* the screen there, so the
         veil has nothing to show around it and its padding would only
         make the form narrower. */
      className="motion-veil fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 max-md:items-stretch max-md:p-0"
      // Closed only by a press that began on the veil too (v0.107): a
      // text selection dragged out of a field and released here is not a
      // request to throw the popup away.
      onPointerDown={(e) => {
        pressedVeil.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressedVeil.current) onClose();
        pressedVeil.current = false;
      }}
    >
      <div
        ref={setBox}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={trapTab}
        /*
          A wide dialog takes 80% of the viewport, capped at 1400px. The
          order form outgrew a fixed 64rem the moment it carried three
          tabs and a rail — on a 1680px laptop that left a third of the
          screen dimmed for nothing — but 80% of a 27" display is a
          2000px popup, which is a different kind of unusable: the eye has
          to travel the whole desk to read one order. The cap is where the
          form stops having anything to do with more width.
        */
        /* `dvh` in `phoneBox` rather than `vh`: iOS counts its toolbars in
           one and not the other, and a `vh` dialog is one whose last row
           sits under the address bar. */
        className={`motion-rise max-h-[90vh] w-full ${wide ? "max-w-[min(80vw,87.5rem)]" : "max-w-lg"} overflow-y-auto rounded-card border border-line bg-card p-6 shadow-xl outline-none ${phoneBox}`}
      >
        {/*
          The title row wears the same lid every pane does — `BAND_CLASS`,
          so the geometry and the tones are stated in one place — and
          arranges its own contents: a popup opens over a page of cream
          cards and needs a top edge of its own, or its first line reads as
          one more row of whatever is behind it.

          Title and close both take equal space so whatever sits in the
          slot is centred on the dialog, not on the gap left over after a
          title of whatever length.
        */}
        {/* `BAND_CLASS` pulls itself out by the 24px padding every other
            host gives it; a full-screen dialog drops to 16px, so the band
            is re-hung to match — left as it was it would bleed 8px past
            each edge and put a horizontal scrollbar on the form. */}
        <div className={`${BAND_CLASS} flex items-center gap-4 ${phoneBand}`}>
          <h2 id={titleId} className="flex flex-1 items-center gap-2 truncate font-display text-lg font-bold">
            {icon && <span className="shrink-0 opacity-70">{icon}</span>}
            <span data-private={privateTitle || undefined} className="truncate">
              {title}
            </span>
          </h2>
          <div ref={setSlot} className="flex shrink-0 items-center" />
          <div className="flex flex-1 justify-end">
            <button
              onClick={onClose}
              aria-label="Close"
              className="rounded-full px-2 py-1 text-lg font-semibold opacity-70 transition hover:bg-band-ink/15 hover:opacity-100"
            >
              ×
            </button>
          </div>
        </div>
        {/* The column the form lays itself out in on a phone; an
            ordinary block on a laptop. */}
        <div className={phoneBody}>
          <ScrollBox.Provider value={box}>
            <HeaderSlot.Provider value={slot}>{children}</HeaderSlot.Provider>
          </ScrollBox.Provider>
        </div>
      </div>
    </div>,
    document.body,
  );
}
