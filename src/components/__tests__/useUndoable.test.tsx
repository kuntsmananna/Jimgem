// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useUndoable } from "../useUndoable";

afterEach(() => {
  vi.useRealTimers();
});

describe("useUndoable", () => {
  it("a call that changes nothing is not a step and does not glue the next edit onto the last", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useUndoable({ n: 0 }));
    act(() => result.current.set({ n: 1 }));
    vi.advanceTimersByTime(400);
    // A no-op inside the window used to restart it...
    act(() => result.current.set((state) => state));
    vi.advanceTimersByTime(400);
    // ...so this edit, 800ms after the first, merged into it.
    act(() => result.current.set({ n: 2 }));
    act(() => result.current.undo());
    expect(result.current.value).toEqual({ n: 1 });
  });

  it("replace changes the present without making a step", () => {
    const { result } = renderHook(() => useUndoable({ n: 0, open: false }));
    act(() => result.current.replace((state) => ({ ...state, open: true })));
    expect(result.current.value.open).toBe(true);
    expect(result.current.canUndo).toBe(false);
  });

  it("several calls in one event chain, each seeing the one before", () => {
    const { result } = renderHook(() => useUndoable({ n: 0 }));
    act(() => {
      result.current.set((state) => ({ n: state.n + 1 }));
      result.current.set((state) => ({ n: state.n + 1 }));
    });
    expect(result.current.value).toEqual({ n: 2 });
  });

  it("undo and redo walk the history", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useUndoable("a"));
    act(() => result.current.set("b"));
    vi.advanceTimersByTime(1000);
    act(() => result.current.set("c"));
    act(() => result.current.undo());
    expect(result.current.value).toBe("b");
    act(() => result.current.redo());
    expect(result.current.value).toBe("c");
  });
});
