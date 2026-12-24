"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { pace, toPlayed, toRecorded } from "./pace";
import { applyEvent, initialState, type RunEvent, type RunPlan } from "./run";

const TICK_MS = 100;

/** Plays recorded events and shortens the waits between them. Real runs use `useLive`. */
export function usePlayback(plan: RunPlan, events: RunEvent[], startFinished: boolean) {
  const marks = useMemo(() => pace(events), [events]);
  const end = marks[marks.length - 1];
  const [played, setPlayed] = useState(startFinished ? end.p : 0);
  const [paused, setPaused] = useState(false);
  const finished = played >= end.p;
  const clock = finished ? end.t : toRecorded(marks, played);

  // Nothing moves by itself for people who asked for less motion. They press Resume, or move the timeline.
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) setPaused(true);
  }, []);

  useEffect(() => {
    if (finished || paused) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const passed = (now - last) / 1000;
      last = now;
      setPlayed((p) => Math.min(end.p, p + passed));
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [finished, paused, end]);

  const due = useMemo(() => events.findLastIndex((e) => e.t <= clock) + 1, [events, clock]);
  const state = useMemo(
    () => events.slice(0, due).reduce((s, e) => applyEvent(plan, s, e), initialState),
    [plan, events, due],
  );

  return {
    state,
    clock,
    end: end.t,
    paused,
    togglePause: useCallback(() => setPaused((p) => !p), []),
    skip: useCallback(() => setPlayed(end.p), [end]),
    /** Goes to a moment of the recorded run and waits there */
    seek: useCallback(
      (t: number) => {
        setPaused(true);
        setPlayed(toPlayed(marks, t));
      },
      [marks],
    ),
    restart: useCallback(() => {
      setPaused(false);
      setPlayed(0);
    }, []),
  };
}
