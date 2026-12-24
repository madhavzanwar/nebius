import { findRun, runs } from "@/engine/store";
import type { RunEvent } from "@/lib/run";

/** Sends every event after `from`, then new ones as they happen. The event id is its position. */
export async function GET(request: Request, { params }: RouteContext<"/api/runs/[id]/events">) {
  const { id } = await params;
  const saved = await findRun(id);
  // A finished run may have left the memory already. Its saved events end the stream just the same.
  const run = runs.get(id) ?? (saved?.done ? { events: saved.events, listeners: new Set<(event: RunEvent) => void>() } : null);
  if (!run) return new Response(null, { status: 404 });

  const resumed = request.headers.get("last-event-id");
  const from = resumed !== null ? Number(resumed) + 1 : Number(new URL(request.url).searchParams.get("from"));
  let position = Number.isInteger(from) && from >= 0 ? from : 0;
  let stop = () => {};

  const stream = new ReadableStream<string>({
    start(controller) {
      const send = (event: RunEvent) => {
        controller.enqueue(`id: ${position++}\ndata: ${JSON.stringify(event)}\n\n`);
        if (event.type === "run.finished") {
          stop();
          controller.close();
        }
      };
      const ping = setInterval(() => controller.enqueue(": still here\n\n"), 20_000);
      stop = () => {
        clearInterval(ping);
        run.listeners.delete(send);
      };
      const missed = run.events.slice(position);
      run.listeners.add(send);
      missed.forEach(send);
    },
    cancel: () => stop(),
  });
  return new Response(stream.pipeThrough(new TextEncoderStream()), {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" },
  });
}
