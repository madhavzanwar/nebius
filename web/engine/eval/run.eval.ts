// Runs the test set: npm run eval. Needs the network, and NEBIUS_API_KEY for the Nemotron column.
import { mkdir, writeFile } from "node:fs/promises";
import { it } from "vitest";
import { fetchProject } from "../engine";
import { readGuide } from "../guide";
import { askNemotron, nemotronEnabled } from "../nemotron";
import cases from "./cases.json";
import { type Answer, type Case, rulesAnswer, type Score, score, situation } from "./score";

it("scores the rules and Nemotron on real failures", async () => {
  const all = cases as unknown as Case[];
  const projects = new Map<string, ReturnType<typeof fetchProject>>();
  for (const c of all) if (!projects.has(c.repo)) projects.set(c.repo, fetchProject(c.repo, c.commit));
  const rows: { id: string; rules: Score; nemotron?: Score; answer?: Answer | null }[] = [];
  // Four at a time is quick without running into rate limits.
  for (let i = 0; i < all.length; i += 4)
    rows.push(
      ...(await Promise.all(
        all.slice(i, i + 4).map(async (c) => {
          const now = situation(c, await projects.get(c.repo)!, all);
          const rules = score(c, now.project, rulesAnswer(now));
          if (!nemotronEnabled()) return { id: c.id, rules };
          const answer = await askNemotron(now.project, now.problem, now.steps, c.python, (g) => readGuide(g, c.repo, c.commit));
          return { id: c.id, rules, nemotron: score(c, now.project, answer), answer };
        }),
      )),
    );
  const cell = (s?: Score) => (s ? `${s.cause ? "yes" : "no "}   ${s.change ? "yes" : "no "}   ` : "not run     ");
  const total = (pick: (r: (typeof rows)[number]) => Score | undefined, key: keyof Score) => rows.filter((r) => pick(r)?.[key]).length;
  console.log(
    [
      `${"".padEnd(30)}rules       Nemotron`,
      `${"".padEnd(30)}cause change cause change`,
      ...rows.map((r) => `${r.id.padEnd(30)}${cell(r.rules)} ${cell(r.nemotron)}`),
      `rules: cause ${total((r) => r.rules, "cause")}/${rows.length}, change ${total((r) => r.rules, "change")}/${rows.length}`,
      nemotronEnabled()
        ? `Nemotron: cause ${total((r) => r.nemotron, "cause")}/${rows.length}, change ${total((r) => r.nemotron, "change")}/${rows.length}`
        : "Nemotron: not run, because NEBIUS_API_KEY is empty",
    ].join("\n"),
  );
  await mkdir(".runs", { recursive: true });
  await writeFile(".runs/eval.json", JSON.stringify(rows, null, 2));
});
