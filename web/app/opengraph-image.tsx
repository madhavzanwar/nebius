import { ImageResponse } from "next/og";
import { example } from "@/lib/example";
import { machineStatus, replay } from "@/lib/run";
import { site } from "@/lib/site";
import { attemptName } from "@/lib/story";

export const alt = `${site.name}: a setup guide goes from broken to working on every machine`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** The real result of the recorded run. The colours are the tokens of ../design.md. */
export default function Image() {
  const { attempts } = replay(example.plan, example.events);
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#0e0f11", color: "#eceef0", padding: 72 }}>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ fontSize: 30, color: "#a0a6ad" }}>{site.name}</div>
        <div style={{ fontSize: 60, lineHeight: 1.15, marginTop: 16, maxWidth: 1000 }}>Find out if a setup guide works, on machines that have never seen it</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", border: "2px solid #272a2f", borderRadius: 16, background: "#15171a", overflow: "hidden" }}>
        {attempts.map((attempt, i) => (
          <div key={i} style={{ display: "flex", borderTop: i > 0 ? "2px solid #272a2f" : "none", fontSize: 28 }}>
            <div style={{ display: "flex", width: 320, padding: "18px 28px" }}>{attemptName(i)}</div>
            {example.plan.machines.map((m) => {
              const works = machineStatus(attempt, m.id) === "passed";
              return (
                <div key={m.id} style={{ display: "flex", flex: 1, padding: "18px 28px", borderLeft: "2px solid #272a2f", background: works ? "rgba(76,195,138,0.12)" : "rgba(255,107,112,0.12)", color: works ? "#4cc38a" : "#ff6b70" }}>
                  {`Python ${m.python}: ${works ? "works" : "broken"}`}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>,
    size,
  );
}
