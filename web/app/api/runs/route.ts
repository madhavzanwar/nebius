import { startRun } from "@/engine/engine";
import { EngineError } from "@/engine/machine";
import { parseRepo } from "@/lib/repo";

export async function POST(request: Request) {
  // Other websites cannot send this content type without permission, so they cannot start runs.
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return Response.json({ error: "Send JSON." }, { status: 415 });
  const body = await request.json().catch(() => null);
  const repo = typeof body?.repo === "string" ? parseRepo(body.repo) : null;
  if (!repo) return Response.json({ error: "That is not a GitHub project link." }, { status: 400 });
  try {
    return Response.json({ id: await startRun(repo) }, { status: 201 });
  } catch (error) {
    if (error instanceof EngineError) return Response.json({ error: error.message }, { status: 422 });
    console.error(error);
    return Response.json({ error: "The test could not start. Try again." }, { status: 500 });
  }
}
