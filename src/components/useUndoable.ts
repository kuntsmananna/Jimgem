"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { overlayDepth } from "./useOverlayDismiss";

/**
 * How long a run of changes counts as one action.
 *
 * Typing a customer's name is one thing a person did, not fourteen, and an
 * undo that gave back "Ann" from "Anna" would be useless. Changes landing
 * within this window replace the top of the stack instead of pushing onto
 * it; a pause starts a new one.
 */
const COALESCE_MS = 500;

/**
 * How far back it remembers. Deep enough to cover a whole form-filling
 * session, bounded because each entry is a full copy of the draft.
 */
const LIMIT = 50;

type Update<T> = T | ((previous: T) => T);

function resolve<T>(next: Update<T>, previous: T): T {
  return typeof next === "function" ? (next as (previous: T) => T)(previous) : next;
}

export interface Undoable<T> {
  value: T;
  set: (next: Update<T>) => void;
  /** Changes the present without making it a step: for view state riding in `T`. */
  replace: (next: Update<T>) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * State that remembers where it has been.
 *
 * A whole form's worth of state in one object rather than an undo per
 * field: an order is edited across three tabs and a money rail, and the
 * only useful step back is "the form as it was a moment ago" — undoing a
 * flavour split while the price it drove stayed put would be worse than no
 * undo at all.
 *
 * Snapshots are whole copies of `T`, which is affordable because a draft
 * is a few dozen fields and the stack is capped: the alternative — storing
 * inverse operations — needs every call site to describe its own undo, and
 * one that forgets leaves the history quietly lying.
 */
export function useUndoable<T>(initial: T): Undoable<T> {
  const [state, setState] = useState<{ past: T[]; present: T; future: T[] }>({
    past: [],
    present: initial,
    future: [],
  });
  /*
   * The history as it stands, read and written synchronously. Each change
   * is worked out here rather than in a setState updater, so a call that
   * changes nothing can be told apart *before* it touches the coalescing
   * clock — a no-op used to restart the window and glue the next real
   * edit onto the previous one — and several calls in one event still
   * chain, each seeing the one before.
   */
  const history = useRef(state);
  const lastEdit = useRef(0);

  const commit = useCallback((next: { past: T[]; present: T; future: T[] }) => {
    history.current = next;
    setState(next);
  }, []);

  const set = useCallback(
    (next: Update<T>) => {
      const current = history.current;
      const value = resolve(next, current.present);
      // A setter handed back the state it was given is not a step. The
      // test is identity, not structure — a deep compare of the whole
      // draft on every keystroke would cost more than the empty step it
      // saves — so a caller that wants a no-op has to *not call*, rather
      // than call with a freshly built copy of what is already here.
      if (Object.is(value, current.present)) return;
      const now = Date.now();
      const continues = now - lastEdit.current < COALESCE_MS;
      lastEdit.current = now;
      commit({
        // Continuing a run advances the present and leaves the past alone,
        // so undo lands before the run started rather than mid-word.
        past:
          continues && current.past.length > 0 ? current.past : [...current.past, current.present].slice(-LIMIT),
        present: value,
        // Any new edit abandons the redo branch — the future it belonged
        // to is not the one being written any more.
        future: [],
      });
    },
    [commit],
  );

  const replace = useCallback(
    (next: Update<T>) => {
      const current = history.current;
      const value = resolve(next, current.present);
      if (Object.is(value, current.present)) return;
      commit({ ...current, present: value });
    },
    [commit],
  );

  const undo = useCallback(() => {
    // Reset the clock, or the next edit would coalesce into the restored
    // state and swallow the step just recovered.
    lastEdit.current = 0;
    const current = history.current;
    if (current.past.length === 0) return;
    commit({
      past: current.past.slice(0, -1),
      present: current.past[current.past.length - 1]!,
      future: [current.present, ...current.future],
    });
  }, [commit]);

  const redo = useCallback(() => {
    lastEdit.current = 0;
    const current = history.current;
    if (current.future.length === 0) return;
    commit({
      past: [...current.past, current.present],
      present: current.future[0]!,
      future: current.future.slice(1),
    });
  }, [commit]);

  return {
    value: state.present,
    set,
    replace,
    undo,
    redo,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  };
}

/** Inputs whose own undo stack is better than ours — see below. */
const TEXTUAL = new Set(["text", "search", "tel", "url", "email", "password", "number", ""]);

function typingInText(): boolean {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement) return true;
  return active instanceof HTMLInputElement && TEXTUAL.has(active.type);
}

/**
 * ⌘Z / Ctrl+Z to undo, add Shift to redo, while `enabled`.
 *
 * Deliberately *not* while the caret is in a text field: the browser's own
 * undo works there at character and selection level, which is what someone
 * mid-word means by undo. Taking the key from it would trade a good undo
 * for a coarse one exactly where the good one exists. A controlled input's
 * native undo fires `input`, so React sees it and the two stay in step.
 */
export function useUndoShortcuts(undo: () => void, redo: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    /*
     * The overlay this form sits in. Read a tick after mounting, because a
     * child's effects run before its parent's and the Modal around the
     * form has not counted itself yet. A popup opened over the form (the
     * client card, a sheet) raises the count, and the shortcut then
     * belongs to that — it used to reach through and undo the form hidden
     * underneath, where nobody could see what changed.
     */
    let depth = -1;
    const settle = window.setTimeout(() => {
      depth = overlayDepth();
    }, 0);
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") return;
      if (typingInText()) return;
      if (depth !== -1 && overlayDepth() > depth) return;
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(settle);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [undo, redo, enabled]);
}
