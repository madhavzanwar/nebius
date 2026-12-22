import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "./fix";
import { readGuide } from "./guide";
import { comparePictures, findPictures, pictureType, typeOutPictures } from "./pictures";

const answers = (answer: unknown) => {
  const call = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] })));
  vi.stubGlobal("fetch", call);
  return call;
};
beforeEach(() => {
  vi.stubEnv("NEBIUS_API_KEY", "test");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const picture = (path: string, line: number) => ({ path, line, mime: "image/png", base64: "AAAA" });

describe("finding pictures in a guide", () => {
  const tree = ["docs/install.png", "a b.jpg", "loss.png", "logo.svg", "plot.webp"];
  const paths = (guide: string) => findPictures(guide, tree, "acme/tiny").map((p) => p.path);

  it("reads Markdown, HTML and reStructuredText, and knows the project's own links", () => {
    expect(paths('![x](./docs/install.png "Title")\n<img width=3 src="a%20b.jpg">\n.. figure:: plot.webp')).toEqual(["docs/install.png", "a b.jpg", "plot.webp"]);
    expect(paths("![x](https://raw.githubusercontent.com/Acme/Tiny/main/loss.png)\n![x](https://github.com/acme/tiny/blob/main/docs/install.png?raw=true)")).toEqual(["loss.png", "docs/install.png"]);
  });

  it("leaves out badges, other sites, other projects, missing files and vector logos", () => {
    expect(paths("![x](https://img.shields.io/a.png)\n![x](https://github.com/other/repo/raw/main/loss.png)\n![x](gone.png)\n![x](logo.svg)\n![x](../../etc/loss.png)")).toEqual([]);
  });

  it("trusts the bytes and not the name", () => {
    expect(pictureType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]))).toBe("image/png");
    expect(pictureType(Buffer.from("../../etc/passwd"))).toBeNull();
  });
});

describe("typing out a guide that only has screenshots", () => {
  const guide = "# Tiny\n\n## Install\n\n![install](install.png)\n\n## Run\n\n![run](run.png)\n\nDone.";
  const project: Project = { guidePath: "README.md", files: { "README.md": guide }, tree: [], pictures: [picture("install.png", 4), picture("run.png", 8)] };

  it("puts the commands below their picture, so the reader finds the steps", async () => {
    expect(readGuide(guide, "acme/tiny", "c0")).toBeNull();
    const call = answers({ pictures: [{ number: 1, terminal: true, commands: ["$ pip install -r requirements.txt"] }, { number: 2, terminal: true, commands: ["python train.py"] }] });
    const typed = (await typeOutPictures(project))!;
    expect(typed).toContain("![install](install.png)\n\n```bash\npip install -r requirements.txt\n```\n");
    expect(readGuide(typed, "acme/tiny", "c0")!.slice(2).map((s) => s.name)).toEqual(["Install requirements", "Run train.py"]);
    expect(String(call.mock.calls[0][1].body)).toContain("data:image/png;base64,AAAA");
  });

  it("adds nothing when the pictures show something else", async () => {
    answers({ pictures: [{ number: 1, terminal: false, commands: ["rm -rf x"] }] });
    expect(await typeOutPictures(project)).toBeNull();
  });
});

describe("comparing a run with the guide's pictures", () => {
  const project: Project = { guidePath: "README.md", files: { "README.md": "" }, tree: [], pictures: [picture("loss.png", 0), picture("logo.png", 1)] };
  const outcome = { output: [{ step: "Run train.py", lines: ["step 500 loss 1.47"] }], made: [{ path: "plot.png", mime: "image/png", base64: "BBBB" }] };
  const compare = async (more: object) => {
    answers({ pictures: [{ number: 1, shows: "A falling loss", result: "differs", reason: "The loss is higher.", quote: "", made: 0, ...more }, { number: 2, shows: "A logo", result: "unrelated", reason: "", quote: "", made: 0 }] });
    return comparePictures(project, [], outcome);
  };

  it("keeps a claim that quotes the output or names a picture the run made", async () => {
    expect(await compare({ quote: "loss 1.47" })).toEqual([{ path: "loss.png", shows: "A falling loss", result: "differs", reason: "The loss is higher." }]);
    expect(await compare({ made: 1, result: "matches" })).toHaveLength(1);
  });

  it("drops a claim that nothing in the run supports", async () => {
    expect(await compare({})).toEqual([]);
    expect(await compare({ quote: "loss 9.99", made: 5 })).toEqual([]);
  });
});
