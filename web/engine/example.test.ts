import { describe, expect, it } from "vitest";
import { inputFiles, isPart, namesMissing } from "./example";

describe("telling a whole example from a part of one", () => {
  it.each([
    ["import numpy as np\nx, (y, z) = f = lambda a, *b: a\nfor i, (k, v) in enumerate(x): print(i, k, v)"],
    ["from a import (\n  Model,\n  load as get,\n)\nwith open('f') as fh, get() as (p, q):\n  m = Model(fh, p, size=3)\n  m.unknown.attribute"],
    ["def f(a: int, *, b=2) -> int:\n  global c\n  c = [d for d in range(a) if (e := d)]\n  return b + e\nprint(f'{name}', rf\"{x}\", '''\nfree text''')  # not code"],
    ["class A(object):\n  def go(self, *args, **kw): return self, args, kw\ntry: A()\nexcept ValueError as e: raise RuntimeError(e)"],
    ["x: int = 1\nx += 1\na[0] = x if x else None\na = []"],
    ["try:\n  from a import f\nexcept ImportError:\n  from b import f\nf()"],
    // A name everybody knows is a missing import, and that is worth finding.
    ["import torch\nx = np.zeros(3)\nplt.plot(x)"],
  ])("accepts %j", (code) => expect([namesMissing(code), isPart(code)]).toEqual([[], false]));

  it("notices what an excerpt leaves out", () => {
    expect(namesMissing("from einops import reduce\ny = reduce(images, 'b c -> b', 'mean')")).toEqual(["images"]);
    expect(namesMissing("from a import Cam\nwith Cam(model=model,\n  layers=layers, size=3) as cam:\n  cam(x=1)")).toEqual(["model", "layers"]);
    expect(namesMissing("from a import f, model\nsize = 3\nf(model=model, size=size, n=size)")).toEqual([]);
    expect(isPart("from a import f\nx = # your picture\nf(x)")).toBe(true);
    expect(isPart("from x.torch import Layer\nfrom x.tensorflow import Layer")).toBe(true);
    expect(isPart("from a import f\n=> from a.b import f")).toBe(true);
  });

  it("knows which files an example opens and which it makes", () => {
    const code = "img = load('cat.jpg')\nfig.savefig('plot.png')\nmake(img, output='new.wav')\n# read('old.png')\nread(\"data/x.csv\")\nname = 'model.bin'";
    expect(inputFiles(code)).toEqual(["cat.jpg", "data/x.csv"]);
  });
});
