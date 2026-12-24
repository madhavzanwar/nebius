/** Checks Python examples without running them: does the guide show a whole example, or only a part of one? */

const KEYWORDS = new Set(
  "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass print raise return self try while with yield case".split(" "),
);
const BUILTINS = new Set(
  ("abs aiter all anext any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex delattr dict dir display divmod enumerate eval exec exit filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow property quit range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip __import__ __name__ __file__ __doc__ " +
    "ArithmeticError AssertionError AttributeError BaseException Exception FileExistsError FileNotFoundError ImportError IndexError KeyError KeyboardInterrupt LookupError MemoryError ModuleNotFoundError NameError NotImplemented NotImplementedError OSError OverflowError PermissionError RuntimeError StopIteration SystemExit TimeoutError TypeError UnicodeDecodeError ValueError Warning UserWarning DeprecationWarning ZeroDivisionError Ellipsis").split(" "),
);
/** Everybody knows what these are, so an example that uses them without importing them is a mistake and not a part of a longer one. */
const WELL_KNOWN = new Set("np numpy torch nn F optim plt matplotlib pd pandas tf tensorflow keras jax jnp os sys math random time json re tqdm Path partial Image cv2 sns scipy sklearn".split(" "));

/** Code without its strings and comments. What an f-string uses is left out too. */
const bare = (code: string): string => code.replace(/(?<!\w)[rbfuRBFU]{0,2}("""|\'\'\')[\s\S]*?\1|(?<!\w)[rbfuRBFU]{0,2}"(?:\\.|[^"\\\n])*"|(?<!\w)[rbfuRBFU]{0,2}'(?:\\.|[^'\\\n])*'|#.*$/gm, (m) => (m.startsWith("#") ? "" : '""'));
const words = (text: string): string[] => text.match(/[A-Za-z_]\w*/g) ?? [];

/**
 * The names that an example uses but never makes, such as `images` in `model(images)`. Everything that might
 * make a name counts, so a whole example is not taken for a part. Some parts can go unnoticed.
 */
export function namesMissing(code: string): string[] {
  const text = bare(code);
  if (/\bimport\s+\*|^\s*[%!]/m.test(text)) return [];
  const made = new Set<string>();
  const make = (pattern: RegExp) => {
    for (const m of text.matchAll(pattern)) words(m[1]).forEach((w) => made.add(w));
  };
  make(/\bimport\s*\(([^)]*)\)/g);
  make(/\bfrom\s+([\w.]+)\s+import\b/g);
  make(/\bimport\s+([^\n(]+)/g);
  make(/\b(?:def|class)\s+(\w+)/g);
  make(/\bdef\s+\w+\s*\(([\s\S]*?)\)\s*(?:->[^:\n]*)?:/g);
  make(/\blambda\s+([^:\n]*):/g);
  make(/\bfor\s+([^\n]*?)\s+in\b/g);
  make(/\bas\s+(\(?[\w, ]+\)?)/g);
  make(/\b(?:global|nonlocal)\s+([^\n]+)/g);
  // `a = 1`, `a, b = f()`, `a: int = 1`, `(a := 1)` and also `f(a=1)`, but not `f(a=a)`, which needs an `a`
  make(/^(?![^=\n]*\w\()[ \t]*([\w([*][\w \t,()[\]*]*?)\s*(?::[^=\n]+)?=(?!=)(?!\s*\1\s*[,)])/gm);
  make(/\b(\w+)\s*:?=(?!=)(?!\s*\1\s*[,)])/g);
  const used = [...text.matchAll(/(?<![\w.])([A-Za-z_]\w*)\b(?!\s*=(?!=))/g)].map((m) => m[1]);
  return [...new Set(used)].filter((w) => !made.has(w) && !KEYWORDS.has(w) && !BUILTINS.has(w) && !WELL_KNOWN.has(w));
}

/** The same name imported from several packages, as in a list of what works with PyTorch and with TensorFlow. The reader picks one. */
const offersChoice = (code: string): boolean => {
  const from = new Map<string, string>();
  for (const [, module, names] of bare(code).matchAll(/^from[ \t]+(\S+)[ \t]+import[ \t]+([\w, \t]+)$/gm))
    for (const name of names.split(",").map((n) => n.trim())) {
      if ((from.get(name) ?? module) !== module) return true;
      from.set(name, module);
    }
  return false;
};

/** A line or two without any import continue what the reader has open already. */
const hasNoImport = (code: string): boolean => !/\bimport\b/.test(bare(code)) && words(bare(code)).some((w) => WELL_KNOWN.has(w));

/** An example that cannot run as it is, because the guide shows only a part of it. */
export const isPart = (code: string): boolean => /^\s*(=>|->|→)|^[ \t]*\w+[ \t]*=[ \t]*$/m.test(bare(code)) || namesMissing(code).length > 0 || offersChoice(code) || hasNoImport(code);

const INPUT = /\.(?:jpe?g|png|bmp|gif|webp|wav|mp3|flac|ogg|m4a|mp4|avi|pdf|csv|npy)$/i;

/** Files that an example opens as they are named in its code, and not files that it makes. */
/** Text files may as well be made by the example, so they count only where the code reads them. */
const TEXT_INPUT = /\.(?:txt|tsv|jsonl?)$/i;
export const isTextInput = (name: string): boolean => TEXT_INPUT.test(name);
const READS = /\b\w*(?:file|load|read|open|train)\w*\(\s*(?:\w+\s*=\s*)?$/i;

export function inputFiles(code: string): string[] {
  const text = code.replace(/(^|\s)#.*$/gm, "");
  const files = [...text.matchAll(/(["'])([\w./-]+)\1/g)].filter(([, , name], i, all) => (INPUT.test(name) || (isTextInput(name) && READS.test(text.slice(0, all[i].index)))) && !name.startsWith("/")).map((m) => ({ name: m[2], before: text.slice(0, m.index) }));
  const written = files.filter((f) => /\b\w*(?:save|write|dump|to_csv|output|out|render|export)\w*\s*(?:=\s*|\([^()]*)$/i.test(f.before)).map((f) => f.name);
  return [...new Set(files.map((f) => f.name))].filter((name) => !written.includes(name));
}
