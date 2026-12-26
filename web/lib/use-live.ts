"use client";

import { useEffect, useRef, useState } from "react";
import { applyEvent, replay, type RunEvent, type RunPlan } from "./run";

/** Waits between tries when the server refuses the stream. After the last one the run counts as gone. */
const RETRY_MS = [1000, 2000, 4000, 8000, 15_000];

export type Connection = "open" | "lost" | "gone";

/** Follows a real run. `events` are the ones the page already had when it loaded. */
export function useLive(plan: RunPlan, events: RunEvent[], done: boolean) {
  const [state, setState] = useState(() => replay(plan, events));
  const [clock, setClock] = useState(state.clock);
  const [connection, setConnection] = useState<Connection>("open");
  /** How many events are here already, so a new stream continues after them */
  const received = useRef(events.length);

  useEffect(() => {
    if (done) return;
    // Logs come in bursts, so draw them together instead of once per line.
    let queue: RunEvent[] = [];
    let running = true;
    let connected = true;
    let tries = 0;
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout>;

    const connect = () => {
      source = new EventSource(`/api/runs/${plan.id}/events?from=${received.current}`);
      source.onopen = () => {
        tries = 0;
        connected = true;
        setConnection("open");
      };
      source.onmessage = (message) => {
        const event = JSON.parse(message.data) as RunEvent;
        queue.push(event);
        received.current++;
        if (event.type === "run.finished") {
          running = false;
          source.close();
        }
      };
      source.onerror = () => {
        if (!running) return;
        connected = false;
        setConnection("lost");
        // The browser tries again after a lost connection, but not after a refusal.
        if (source.readyState !== EventSource.CLOSED) return;
        if (tries < RETRY_MS.length) retry = setTimeout(connect, RETRY_MS[tries++]);
        else setConnection("gone");
      };
    };
    connect();

    const timer = setInterval(() => {
      if (queue.length > 0) {
        const batch = queue;
        queue = [];
        setState((s) => batch.reduce((next, e) => applyEvent(plan, next, e), s));
        setClock((c) => Math.max(c, batch[batch.length - 1].t));
      } else if (running && connected) setClock((c) => c + 0.1);
    }, 100);
    return () => {
      clearInterval(timer);
      clearTimeout(retry);
      source.close();
    };
    // A page load fixes `done`; the stream continues from there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.id]);

  return { state, clock, connection };
}
