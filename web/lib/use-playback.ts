"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { applyEvent, initialState, type RunEvent, type RunPlan } from "./run";

const TICK_MS = 100;

/**
 * Plays recorded events on a sped-up clock. When the test engine exists, a hook with the same
 * return shape can fold its live events instead, and the screens stay unchanged.
 */
export function usePlayback(plan: RunPlan, events: RunEvent[], speed: number, startFinished: boolean) {
  const end = events.at(-1)?.t ?? 0;
  const [clock, setClock] = useState(startFinished ? end : 0);
  const [paused, setPaused] = useState(false);
  const finished = clock >= end;

  useEffect(() => {
    if (finished || paused) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const passed = ((now - last) / 1000) * speed;
      last = now;
      setClock((c) => Math.min(end, c + passed));
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [finished, paused, end, speed]);

  const due = useMemo(() => events.findLastIndex((e) => e.t <= clock) + 1, [events, clock]);
  const state = useMemo(
    () => events.slice(0, due).reduce((s, e) => applyEvent(plan, s, e), initialState),
    [plan, events, due],
  );

  return {
    state,
    clock,
    paused,
    togglePause: useCallback(() => setPaused((p) => !p), []),
    skip: useCallback(() => setClock(end), [end]),
    restart: useCallback(() => {
      setPaused(false);
      setClock(0);
    }, []),
  };
}
