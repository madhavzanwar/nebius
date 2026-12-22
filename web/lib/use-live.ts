"use client";

import { useEffect, useState } from "react";
import { applyEvent, replay, type RunEvent, type RunPlan } from "./run";

/** Follows a real run. `events` are the ones the page already had when it loaded. */
export function useLive(plan: RunPlan, events: RunEvent[], done: boolean) {
  const [state, setState] = useState(() => replay(plan, events));
  const [clock, setClock] = useState(state.clock);
  const [lost, setLost] = useState(false);
  const from = events.length;

  useEffect(() => {
    if (done) return;
    const source = new EventSource(`/api/runs/${plan.id}/events?from=${from}`);
    // Logs come in bursts, so draw them together instead of once per line.
    let queue: RunEvent[] = [];
    let running = true;
    const flush = () => {
      if (queue.length > 0) {
        const batch = queue;
        queue = [];
        setState((s) => batch.reduce((next, e) => applyEvent(plan, next, e), s));
        setClock((c) => Math.max(c, batch[batch.length - 1].t));
      } else if (running) setClock((c) => c + 0.1);
    };
    const timer = setInterval(flush, 100);
    source.onopen = () => setLost(false);
    source.onmessage = (message) => {
      const event = JSON.parse(message.data) as RunEvent;
      queue.push(event);
      if (event.type === "run.finished") {
        running = false;
        source.close();
      }
    };
    source.onerror = () => {
      if (running) setLost(true);
    };
    return () => {
      clearInterval(timer);
      source.close();
    };
    // A page load fixes `from` and `done`; the stream continues from there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.id]);

  return { state, clock, lost };
}
