import type { FindingKind, LogLine } from "@/lib/run";

export type RuleName =
  | "managed-python" | "asks-install" | "asks-limit" | "old-pip" | "removed-part" | "numpy-abi" | "numpy-scalar" | "protobuf" | "sklearn-name" | "removed-module" | "setuptools" | "no-version" | "numpy-removed" | "numpy-ragged"
  | "package-mismatch" | "old-release" | "missing-module" | "missing-header" | "missing-library" | "missing-file" | "missing-program" | "apt-package" | "old-pin" | "python-range" | "tensorflow-1" | "tensorflow-2.3" | "keras-too-new" | "keras-3" | "no-set" | "other";

export interface Diagnosis {
  rule: RuleName;
  /** The package, module or program it is about */
  subject?: string;
  /** The Python version of the machine, when the fix depends on it */
  python?: string;
  /** The Python versions that would do, when the error tells */
  range?: string;
  kind: FindingKind;
  title: string;
  cause: string;
  fix: string;
  /** The log line that proves it */
  text: string;
}

interface Rule {
  pattern: RegExp;
  kind: FindingKind;
  /** Set when there may be an automatic fix */
  name?: RuleName;
  /** What it is about, when the line itself does not name it */
  subject?: string;
  explain: (m: RegExpMatchArray, python: string) => Omit<Diagnosis, "kind" | "text" | "rule" | "subject">;
}

/** Packages whose import name differs from the name pip needs */
const PIP_NAMES: Record<string, string> = {
  cv2: "opencv-python", PIL: "pillow", sklearn: "scikit-learn", skimage: "scikit-image", yaml: "pyyaml",
  bs4: "beautifulsoup4", pkg_resources: "setuptools", distutils: "setuptools",
};

/** Parts that a well-known package dropped: the first version without it, and the first Python that has no older version. */
export const REMOVED_PARTS: Record<string, { name: string; limit: string; pythonBelow: string }> = {
  "torchvision.transforms.functional_tensor": { name: "torchvision", limit: "0.17", pythonBelow: "3.12" },
  // gym, before its reset() took the seed
  gym: { name: "gym", limit: "0.26", pythonBelow: "3.12" },
  "torch._six": { name: "torch", limit: "2.0", pythonBelow: "3.12" },
};
/** Old names for Python's own types, which NumPy removed in version 1.24 */
export const NUMPY_ALIAS = /^(float|int|bool|object|str|complex|long|unicode)$/;

/** The first rule that matches wins, so exact causes come before general ones. */
/** TensorFlow says at every start whether it finds a GPU, and then goes on without one */
const LOOKS_FOR_GPU = /\btensorflow\/\S*\/(?:dso_loader|cuda_\w+|gpu_device)\.cc:/;

const RULES: Rule[] = [
  {
    pattern: /RuntimeError: "\w+" not implemented for 'Half'/,
    kind: "untested",
    explain: () => ({
      title: "This step needs a GPU",
      cause: "It computes with half precision, which this PyTorch does not support on a CPU, and this machine has only a CPU.",
      fix: "Test it on a GPU machine. If the project has an option for full precision, the guide should show it for a CPU.",
    }),
  },
  {
    pattern: /Torch not compiled with CUDA enabled|No CUDA GPUs are available|Found no NVIDIA driver|libcuda\.so|CUDA_HOME environment variable is not set|no NVIDIA GPU detected|(?:need|require)s?\b[^.]{0,30}\b(?:NVIDIA|CUDA)\b[^.]{0,12} GPU|Attempting to deserialize object on a CUDA device/i,
    kind: "untested",
    explain: () => ({
      title: "This step needs a GPU",
      cause: "The command asks for an NVIDIA GPU, and this machine has only a CPU.",
      fix: "Test it on a GPU machine. If the project also runs on a CPU, the guide should show that command.",
    }),
  },
  {
    pattern: /subprocess\.\w+\(.*\bnvcc\b|CUDA_HOME environment variable is not set|No such file or directory: '[^']*nvcc'/,
    kind: "untested",
    explain: () => ({
      title: "This step needs a GPU",
      cause: "The package is built with NVIDIA's compiler nvcc, and this machine has no GPU and no CUDA tools.",
      fix: "Test it on a GPU machine, and list CUDA as a requirement in the guide.",
    }),
  },
  {
    pattern: /(?:Could not resolve host:?|Failed to resolve|unable to resolve host address|HTTPS?ConnectionPool\(host=|error sending request for url \(https?:\/\/)\s*['"‘]?([\w.-]+)|Temporary failure in name resolution|Name or service not known|CERTIFICATE_VERIFY_FAILED|\b(?:HTTP Error|HTTPError:|error:|HTTP status (?:client|server) error) \(?(?:403|429|5\d\d)\b/i,
    kind: "untested",
    explain: (m) => ({
      title: m[1] ? `Could not reach ${m[1]}` : "A download was refused",
      cause: "The step downloads something that this test machine could not get. That may be our network and not the guide.",
      fix: "Test again from a machine with open internet access.",
    }),
  },
  {
    pattern: /No space left on device|MemoryError|DefaultCPUAllocator: can't allocate memory|^Killed$/,
    kind: "untested",
    explain: () => ({
      title: "The test machine was too small",
      cause: "The step ran out of memory or disk space on this machine.",
      fix: "Test it on a bigger machine, and state the needed size in the guide.",
    }),
  },
  {
    pattern: /(?:^|: )(?:sudo: )?(conda|mamba|poetry|uv|docker|nvidia-smi|nvcc): command not found/,
    kind: "untested",
    explain: (m) => ({
      title: `This machine does not have ${m[1]}`,
      cause: `The guide expects ${m[1]} to be installed already.`,
      fix: `Test it on a machine with ${m[1]}, and list it as a requirement in the guide.`,
    }),
  },
  {
    pattern: /error: externally-managed-environment/,
    kind: "guide",
    name: "managed-python",
    explain: () => ({
      title: "Ubuntu 24.04 blocks this install command",
      cause: "The command installs into the system's own Python. Newer Ubuntu versions refuse that, to protect the system.",
      fix: "Create a virtual environment first, and install with pip but without sudo.",
    }),
  },
  {
    pattern: /E: (?:Unable to locate package|Package '?)\s*([\w.+-]+)(?:'? has no installation candidate)?/,
    kind: "guide",
    name: "apt-package",
    explain: (m) => ({
      title: `Ubuntu no longer has the package ${m[1]}`,
      cause: "The system package was renamed or removed in current Ubuntu versions.",
      fix: "Replace it with the current package name.",
    }),
  },
  {
    pattern: /\w+\.py: error: the following arguments are required: (.+)/,
    kind: "guide",
    explain: (m) => ({
      title: "The guide's command leaves out required options",
      cause: `The program does not start without ${m[1].trim()}.`,
      fix: "Show the whole command in the guide.",
    }),
  },
  {
    pattern: /assert len\(weights\) == expected_node_count/,
    kind: "guide",
    name: "old-pip",
    explain: (_, python) => ({
      title: "The pip of a new environment stops with a fault of its own",
      cause: `The pip that comes with Python ${python} cannot put these packages in order. Newer versions of pip can.`,
      fix: "Upgrade pip before the first install.",
    }),
  },
  {
    pattern: /ContextualVersionConflict: \(([\w.-]+) /,
    kind: "guide",
    name: "old-pip",
    explain: (m, python) => ({
      title: "The pip of a new environment is too old for this package",
      cause: `The package needs others while it is built. The pip that comes with Python ${python} leaves that to setuptools, which picked versions of ${m[1]} that do not fit together.`,
      fix: "Upgrade pip before the first install.",
    }),
  },
  {
    // Old packages read their own version this way while they are built.
    pattern: /module 'configparser' has no attribute 'SafeConfigParser'/,
    kind: "guide",
    name: "python-range",
    explain: (_, python) => ({
      title: `A package does not install on Python ${python}`,
      cause: "Its setup file uses a part of Python that version 3.12 removed.",
      fix: "Create the environment with a Python version before 3.12.",
      range: "<3.12",
    }),
  },
  {
    pattern: /(?:only versions|requires a different Python: \S+ not in) '?([<>=!~][<>=!~\d.*, ]*\d(?:\.\*)?)/,
    kind: "guide",
    name: "python-range",
    explain: (m, python) => ({
      title: `A package does not support Python ${python}`,
      cause: `One of the packages works only with Python ${m[1]}.`,
      fix: "Create the environment with a Python version that fits.",
      range: m[1],
    }),
  },
  {
    pattern: /The 'sklearn' PyPI package is deprecated/,
    kind: "guide",
    name: "sklearn-name",
    explain: () => ({
      title: "The package name sklearn no longer installs",
      cause: "The sklearn name on PyPI was retired and now stops with an error.",
      fix: "Replace sklearn with scikit-learn in the requirements.",
    }),
  },
  {
    pattern: /No module named '(distutils|imp|asyncore|asynchat)(?:\.\w+)*'/,
    kind: "guide",
    name: "removed-module",
    explain: (m, python) => ({
      title: `Python ${python} no longer includes ${m[1]}`,
      cause: `The project uses ${m[1]}, which was removed from Python in version 3.12.`,
      fix: m[1] === "distutils" ? "Install setuptools first, or state that Python 3.11 is the newest that works." : "State that Python 3.11 is the newest that works.",
      range: "<3.12",
    }),
  },
  {
    pattern: /^error: .*\beasy_install-/,
    kind: "guide",
    name: "setuptools",
    explain: () => ({
      title: "The old install command picks packages that do not install",
      cause: "python setup.py install does not use pip. It can choose unfinished releases, and it cannot install many modern packages.",
      fix: "Install with pip install . in place of setup.py.",
    }),
  },
  {
    pattern: /No module named '?(setuptools|pkg_resources)\b/,
    kind: "guide",
    name: "setuptools",
    explain: (m, python) => ({
      title: "The guide needs setuptools but never installs it",
      cause: `New environments on Python ${python} come without a usable ${m[1]}.`,
      fix: "Install with pip install . in place of setup.py, or install setuptools first.",
    }),
  },
  {
    pattern: /module 'tensorflow\.(?:_api\.v1\.)?compat\.v2' has no attribute '__internal__'/,
    kind: "guide",
    name: "keras-too-new",
    explain: () => ({
      title: "keras is newer than TensorFlow",
      cause: "keras is a package of its own. Without a limit, pip installs one that the older TensorFlow here cannot work with.",
      fix: "Limit keras to a version older than 2.4.",
    }),
  },
  {
    pattern: /Argument\(s\) not recognized: \{'(lr|decay)'|Layer count mismatch when loading weights from file|(Keras 3) only supports V3 `\.keras` files/,
    kind: "guide",
    name: "keras-3",
    explain: (m) => ({
      title: "The project was written for Keras 2",
      cause: `TensorFlow 2.16 and newer bring Keras 3, which ${m[1] ? `no longer accepts ${m[1]}` : "no longer reads the older model files"}.`,
      fix: "Install tf_keras, which is Keras 2, and set TF_USE_LEGACY_KERAS=1.",
    }),
  },
  {
    pattern: /cannot import name '(multi_gpu_model)' from '(?:tensorflow\.)?keras\.utils/,
    kind: "guide",
    name: "tensorflow-2.3",
    explain: (m, python) => ({
      title: "The project needs TensorFlow 2.3 or older",
      cause: `The code uses ${m[1]}, which TensorFlow 2.4 removed. Older versions exist only for Python 3.8 and older, and this machine has Python ${python}.`,
      fix: "Create the environment with Python 3.8, and install TensorFlow 2.3 there.",
    }),
  },
  {
    // Parts of TensorFlow 1 that version 2 no longer has, or a version 1 that this Python cannot install
    pattern: /module 'tensorflow' has no attribute '(app|placeholder|Session|InteractiveSession|contrib|flags|get_variable|variable_scope|ConfigProto|GPUOptions|global_variables_initializer|set_random_seed|reset_default_graph|get_default_graph|log|layers|logging|gfile|truncated_normal|random_normal|trainable_variables|summary\.FileWriter)'|No module named 'tensorflow\.(contrib|examples)\b|No matching distribution found for (tensorflow(?:-gpu)?(?:==1\.[\d.]+|<=?(?:1\.[\d.]+|2(?:\.0)*)(?![\d.])))/,
    kind: "guide",
    name: "tensorflow-1",
    explain: (m, python) => ({
      title: "The project needs TensorFlow 1",
      cause: `${m[3] ? `The guide asks for ${m[3]}` : `The code uses tf.${m[1] ?? m[2]}, which TensorFlow 2 no longer has`}. TensorFlow 1 exists only for Python 3.7 and older, and this machine has Python ${python}.`,
      fix: "Create the environment with Python 3.7, and install TensorFlow 1 there.",
    }),
  },
  {
    pattern: /No matching distribution found for ([^\s(]+)|Could not find a version that satisfies the requirement ([^\s(]+)/,
    kind: "guide",
    name: "no-version",
    explain: (m, python) => ({
      title: `${m[1] ?? m[2]} is not available for Python ${python}`,
      cause: "pip found no release of this package that fits this Python version.",
      fix: "Pin a version that was released for this Python version, or state which versions work.",
    }),
  },
  {
    pattern: /module 'numpy' has no attribute '(\w+)'|`np\.(\w+)` was removed/,
    kind: "guide",
    name: "numpy-removed",
    explain: (m) => ({
      title: "The code does not work with the current NumPy",
      cause: `It uses np.${m[1] ?? m[2]}, which newer NumPy versions removed. The guide does not limit the version.`,
      fix: "Pin an older NumPy in the requirements, or update the code.",
      // NumPy 1.24 removed these names, and older versions do not exist for Python 3.12.
      ...(NUMPY_ALIAS.test(m[1] ?? m[2]) && { range: "<3.12" }),
    }),
  },
  {
    pattern: /setting an array element with a sequence\. The requested array has an inhomogeneous shape/,
    kind: "guide",
    name: "numpy-ragged",
    explain: () => ({
      title: "The code does not work with the current NumPy",
      cause: "It builds an array from rows of different lengths, which NumPy 1.24 and newer refuse. The guide does not limit the version.",
      fix: "Pin a NumPy version older than 1.24 where Python allows it, or update the code.",
      range: "<3.12",
    }),
  },
  {
    pattern: /(?:AttributeError: module '([\w.]+)' has no attribute|ImportError: cannot import name '[\w.]+' from (?:partially initialized module )?'([\w.]+)')/,
    kind: "guide",
    name: "package-mismatch",
    explain: (m) => ({
      title: `The code does not match the installed ${(m[1] ?? m[2]).split(".")[0]}`,
      cause: "The code uses something that this version of the package does not have.",
      fix: `Pin the version of ${(m[1] ?? m[2]).split(".")[0]} that the project was written for.`,
    }),
  },
  {
    pattern: /AttributeError: '\w+Env' object has no attribute 'seed'/,
    kind: "guide",
    name: "removed-part",
    subject: "gym",
    explain: () => ({
      title: "The code does not match the installed gym",
      cause: "It uses env.seed(), which gym 0.26 removed. The guide does not limit the version.",
      fix: "Install a gym version before 0.26.",
    }),
  },
  {
    pattern: new RegExp(`No module named '(${Object.keys(REMOVED_PARTS).join("|").replaceAll(".", "\\.")})'`),
    kind: "guide",
    name: "removed-part",
    explain: (m) => ({
      title: `The code does not match the installed ${REMOVED_PARTS[m[1]].name}`,
      cause: `It uses ${m[1]}, which ${REMOVED_PARTS[m[1]].name} ${REMOVED_PARTS[m[1]].limit} removed. The guide does not limit the version.`,
      fix: `Install a ${REMOVED_PARTS[m[1]].name} version before ${REMOVED_PARTS[m[1]].limit}.`,
      range: `<${REMOVED_PARTS[m[1]].pythonBelow}`,
    }),
  },
  {
    pattern: /TypeError: only 0-dimensional arrays can be converted to Python scalars/,
    kind: "guide",
    name: "numpy-scalar",
    explain: () => ({
      title: "The code does not work with NumPy 2.4",
      cause: "It uses an array with one number as a plain number. NumPy allowed that until version 2.3, and the guide does not limit the version.",
      fix: "Install a NumPy version before 2.4.",
    }),
  },
  {
    pattern: /RuntimeError: Numpy is not available|numpy\.core\.multiarray failed to import/,
    kind: "guide",
    name: "numpy-abi",
    explain: () => ({
      title: "An installed package does not work with NumPy 2",
      cause: "The package was built for NumPy 1, and pip installed NumPy 2 next to it. The guide does not limit the version.",
      fix: "Install a NumPy version before 2.",
    }),
  },
  {
    pattern: /SyntaxError: Missing parentheses in call to '(?:print|exec)'/,
    kind: "guide",
    explain: () => ({
      title: "The code is written for Python 2",
      cause: "It uses commands in a form that Python 3 does not accept. Python 2 ended in 2020, and new systems do not have it.",
      fix: "Update the code to Python 3, for example with the tool 2to3. A change to the guide cannot solve this.",
    }),
  },
  {
    pattern: /TypeError: Descriptors cannot (?:not )?be created directly/,
    kind: "guide",
    name: "protobuf",
    explain: () => ({
      title: "An installed package does not work with the current protobuf",
      cause: "The package was made for protobuf 3, and pip installed a newer one next to it. The guide does not limit the version.",
      fix: "Install a protobuf version before 3.21.",
    }),
  },
  {
    pattern: /No module named 'keras\.(?:utils\.generic_utils|engine\.topology)'/,
    kind: "guide",
    name: "tensorflow-1",
    explain: () => ({
      title: "The project was written for an old Keras",
      cause: "The code uses parts of Keras from the time of TensorFlow 1. The Keras that pip installs today no longer has them.",
      fix: "Create the environment with Python 3.7, and install a TensorFlow before 2 in it.",
    }),
  },
  {
    // The package itself says which of its versions still has the part.
    pattern: /No module named '(\w+)\..*\bpin ['"`]?\1<\d/,
    kind: "guide",
    name: "asks-limit",
    explain: (m) => ({
      title: `The installed ${m[1]} is too new for this project`,
      cause: `The code uses a part of ${m[1]} that newer versions no longer have. The error says so itself.`,
      fix: `Limit ${m[1]} to the version that the error names.`,
    }),
  },
  {
    pattern: /ModuleNotFoundError: No module named '(\w+)\.([\w.]+)'/,
    kind: "unknown",
    explain: (m) => ({
      title: `${m[1]} has no part called ${m[2]}`,
      cause: `Either ${m[1]} is not installed completely, or this version no longer has that part.`,
      fix: `Check which version of ${m[1]} the project was written for.`,
    }),
  },
  {
    // A warning about a missing module is not what stopped the program.
    pattern: /^(?!.*\w*Warning: ).*(?:ModuleNotFoundError: No module named|: No module named) '?([\w]+)/,
    kind: "guide",
    name: "missing-module",
    explain: (m) => ({
      title: `The guide never installs ${PIP_NAMES[m[1]] ?? m[1]}`,
      cause: `The code imports ${m[1]}, but no step before this one installs it.`,
      fix: `Add pip install ${PIP_NAMES[m[1]] ?? m[1]}, or the project's requirements file, to the guide.`,
    }),
  },
  {
    pattern: /ImportError: (lib(?:GL|xcb|gthread-2\.0|glib-2\.0|SM|Xext|Xrender|sndfile|gomp)\.so[.\d]*): cannot open shared object file/,
    kind: "guide",
    name: "missing-library",
    explain: (m) => ({
      title: `A system library is missing (${m[1]})`,
      cause: "An installed Python package needs a system library that a fresh Ubuntu does not have. The guide does not mention it.",
      fix: "List the system packages to install.",
    }),
  },
  {
    pattern: /fatal error: ([\w./-]+): No such file or directory|(?:Failed building wheel|Failed to build) (?:for )?'?([\w-]+)/,
    kind: "guide",
    name: "missing-header",
    explain: (m) => ({
      title: m[1] ? `A system library is missing (${m[1]})` : `${m[2]} could not be built`,
      cause: "pip found no ready-made package for this machine, so it tried to compile one and failed.",
      fix: "List the system packages to install first, or pin a version that has a ready-made package.",
    }),
  },
  {
    pattern: /\[Errno 2\] No such file or directory: '(cmake|swig|ffmpeg)'/,
    kind: "guide",
    name: "missing-program",
    explain: (m) => ({
      title: `The guide never installs ${m[1]}`,
      cause: `A step uses ${m[1]}, which a fresh Ubuntu machine does not have.`,
      fix: `Add the step that installs ${m[1]}.`,
    }),
  },
  {
    pattern: /can't open file '([^']+)'|(?:cd|bash|cat|source): ([^:]+): No such file or directory|FileNotFoundError:.*?'([^']+)'/,
    kind: "guide",
    name: "missing-file",
    explain: (m) => ({
      title: `${(m[1] ?? m[2] ?? m[3]).split("/").filter(Boolean).pop()} does not exist`,
      cause: "The command uses a file or folder that is not there at this point in the guide.",
      fix: "Correct the path, or add the step that creates the file.",
    }),
  },
  {
    pattern: /^\s*assert (?:os\.path|osp|path)\.(?:exists|isfile|isdir)\(([\w.]+)\)/,
    kind: "guide",
    name: "missing-file",
    explain: () => ({
      title: "A file that the code needs does not exist",
      cause: "The code checks that a file is there before it goes on, and it is not. No step of the guide makes or downloads it.",
      fix: "Add the step that gets the file.",
    }),
  },
  {
    pattern: /ImportError: \S*\/site-packages\/(?:\S*\/)?_?([A-Za-z]\w*?)\.\S*\.so: undefined symbol/,
    kind: "guide",
    name: "old-pin",
    explain: (m, python) => ({
      title: `The installed ${m[1]} does not work on Python ${python}`,
      cause: `This version of ${m[1]} was written for an older Python. It installs, but it stops as soon as it is used.`,
      fix: `Allow a newer ${m[1]} on Python ${python}.`,
    }),
  },
  {
    pattern: /error: '(u?int(?:8|16|32|64)_t)' (?:does not name a type|was not declared|has not been declared)/,
    kind: "unknown",
    name: "old-release",
    explain: (m) => ({
      title: "The C++ code does not build with this compiler",
      cause: `The code uses ${m[1]} without including <cstdint>. Older compilers let that pass, and newer ones do not.`,
      fix: "Add #include <cstdint> to the file, or point the guide to a release that has it.",
    }),
  },
  {
    pattern: /([\w.-]+): command not found/,
    kind: "guide",
    name: "missing-program",
    explain: (m) => ({
      title: `The guide never installs ${m[1]}`,
      cause: `The command uses ${m[1]}, which a fresh Ubuntu machine does not have.`,
      fix: `Add the step that installs ${m[1]}.`,
    }),
  },
  {
    // The program knows what is missing and says how to get it.
    pattern: /(?:requires?|needs?|missing|install)\b.*\bpip3? install (?:-U |--upgrade )?['"`]?(?!pip\b)([A-Za-z][\w.-]*(?:\[[\w,-]+\])?)/i,
    kind: "guide",
    name: "asks-install",
    explain: (m) => ({
      title: `The guide never installs ${m[1]}`,
      cause: "The program stops and says that this package is missing. No step before this one installs it.",
      fix: `Add pip install ${m[1]} to the guide.`,
    }),
  },
  {
    pattern: /EOFError: EOF when reading a line/,
    kind: "untested",
    explain: () => ({
      title: "This step waits for someone to type",
      cause: "The command asks a question, and an automatic test cannot answer it.",
      fix: "Offer an option that answers the question in the command itself.",
    }),
  },
];

const LOOKS_LIKE_ERROR = /^\s*(?:[\w.]*(?:Error|Exception)\b|error:|ERROR:|fatal:|E: )/;
/** pip ends a failed build with lines that only say that it failed. */
const PIP_SUMMARY = /error: (?:metadata-generation-failed|subprocess-exited-with-error)/;
export const isErrorLine = (text: string): boolean =>
  /^\s*(?:ERROR|error|fatal|E): |^(?:[\w.]+\.)?\w*(?:Error|Exception)(?::|$)|^Traceback |command not found$/.test(text);

/** Explains a failed step from its log. */
/** Causes inside a package build that say more than "this version is too old". */
const OTHER_BUILD_FAULT = /fatal error: \S+: No such file|The 'sklearn' PyPI package|Max retries exceeded|No space left/;

/**
 * An old pinned version often has no ready-made file for a new Python. pip then builds it from source,
 * and whatever stops that build says nothing about the project itself.
 */
function oldPin(output: string[], python: string): Diagnosis | null {
  const at = output.findLastIndex((l) => /error: metadata-generation-failed|subprocess-exited-with-error|BackendUnavailable|Failed building wheel for/.test(l));
  if (at < 0 || output.some((l) => OTHER_BUILD_FAULT.test(l))) return null;
  const same = (a: string, b: string) => a.toLowerCase().replace(/[-_.]+/g, "-") === b.toLowerCase().replace(/[-_.]+/g, "-");
  const source = /(?:Downloading|Using cached) (?:\S*\/)?([\w.-]+?)-(\d[\w.]*?)\.(?:tar\.gz|zip)\b/;
  // Older pip versions build with setup.py install.
  const failed = /Failed building wheel for ([\w.-]+)|Running setup\.py install for ([\w.-]+) did not run/;
  const named = output.findLast((l) => failed.test(l))?.match(failed)?.slice(1).find(Boolean);
  // Without a name, it is the package that pip had just downloaded.
  const text = output.slice(0, at).findLast((l) => source.test(l) && (!named || same(l.match(source)![1], named)));
  const name = text?.match(source)?.[1];
  const pin = name && output.map((l) => l.match(/^\s*Collecting ([\w.-]+)==([\w.]+)/)).find((m) => m && same(m[1], name));
  if (!text || !pin) return null;
  return {
    kind: "guide",
    rule: "old-pin",
    subject: `${pin[1]}==${pin[2]}`,
    python,
    range: `<${python}`,
    title: `${pin[1]} ${pin[2]} does not install on Python ${python}`,
    cause: `This pinned version has no ready-made file for Python ${python}, so pip tried to build it from source and failed.`,
    fix: `Allow a newer ${pin[1]} on Python ${python}.`,
    text: text.trim(),
  };
}

/** The lines with which wget and curl give up */
const GAVE_UP = /^(?:Unable to establish SSL connection|Giving up\.|curl: \(\d+\) |wget: unable to |Connecting to .* failed: Connection refused|\S+ \S+ ERROR \d{3}: )/;

/** A script can carry on after wget or curl gave up, so its later errors, or having none, say little. */
export function failedDownload(log: LogLine[]): Diagnosis | null {
  const output = log.filter((l) => l.level !== "command").map((l) => l.text);
  const at = output.findIndex((l) => GAVE_UP.test(l));
  if (at < 0) return null;
  const text = output[at].trim();
  const gone = /\berror:? (?:404|410)\b/i.test(text);
  const named = /(?:Connecting to|Resolving|resolve host:?|resolve host address|connect to|connection to) ['"‘]?([\w-]+(?:\.[\w-]+)+)/;
  const host = output.slice(0, at + 1).findLast((l) => named.test(l))?.match(named)![1];
  return {
    kind: gone ? "guide" : "untested",
    rule: "other",
    title: gone ? "A download no longer exists" : host ? `Could not reach ${host}` : "A download was refused",
    cause: gone
      ? `The step downloads a file that ${host ?? "the server"} no longer has.`
      : "The step downloads something that this test machine could not get. That may be our network and not the guide.",
    fix: gone ? "Point the step to a place that still has the file." : "Test again from a machine with open internet access.",
    text,
  };
}

/** A script that fetches files with a silent wget goes on without them. Only its next commands show it. */
export function emptyHanded(log: LogLine[]): Diagnosis | null {
  const text = log.find((l) => l.level !== "command" && /^(?:mv|unzip|tar|gunzip): .*(?:cannot stat|cannot find or open|Cannot open)/.test(l.text))?.text.trim();
  return text === undefined ? null : {
    kind: "untested",
    rule: "other",
    title: "A script did not get the files it fetches",
    cause: "It went on after a download failed and did not say why. The address may be gone, or this test machine could not reach it.",
    fix: "Run the download by hand to see which one it is. The script should stop when a download fails.",
    text,
  };
}

const MAX_LINE = 500;

export function diagnose(log: LogLine[], python: string): Diagnosis {
  // The start of a line says what is wrong. Searching all of a very long one takes too long.
  const output = log.filter((l) => l.level !== "command" && !LOOKS_FOR_GPU.test(l.text)).map((l) => l.text.slice(0, MAX_LINE));
  const first = oldPin(output, python) ?? failedDownload(log);
  if (first) return first;
  for (const rule of RULES) {
    // The last match is closest to the failure.
    const text = output.findLast((l) => rule.pattern.test(l));
    if (text === undefined) continue;
    const match = text.match(rule.pattern)!;
    return { kind: rule.kind, rule: rule.name ?? "other", subject: rule.subject ?? match.slice(1).find(Boolean), ...rule.explain(match, python), python, text: text.trim() };
  }
  return {
    kind: "unknown",
    rule: "other",
    title: "This step stopped with an error",
    cause: "The cause is not one the checker knows yet. The log shows the full error.",
    fix: "Read the log, then correct the guide or the project.",
    text: (output.findLast((l) => LOOKS_LIKE_ERROR.test(l) && !PIP_SUMMARY.test(l)) ?? output.findLast((l) => LOOKS_LIKE_ERROR.test(l)) ?? output.findLast((l) => l.trim()) ?? "No output").trim(),
  };
}

/** A line where a program says that something went wrong */
const SAYS_ERROR = /^\s*(?:(?:\w+\.)*\w*(?:Error|Exception):\s+\S|(?:Error|ERROR|Exception)\b[:!]?\s+\S|(?:Failed|FAILED) to\s)/;
/** A measured value, such as `Error: 0.31`, or a message that programs print while all is well */
const HARMLESS =
  /(?:Error|ERROR)\b[^"']*?[:=\s]\s*(?:[-+]?\d*\.\d+(?:e[-+]?\d+)?|[-+]?\d+)\s*%?\s*$|\berror (?:rate|bars?)\b|HSTS|MessageFactory|_ARRAY_API not found|dependency resolver|\b(?:try(?:ing)?|retry(?:ing)?) (?:the )?(?:next|again|another)\b|\bretrying\b/i;

/**
 * Finds the error of a program that reported it and then ended, or went on, as if all was well. It counts
 * when it is the last thing the program says, or when the same one came again and again. A single error on
 * the way is not enough, because many programs try something and then have another way.
 */
export function hiddenError(log: LogLine[], python: string): Diagnosis | null {
  const lines: string[] = [];
  let ignored = false;
  for (const { level, text } of log) {
    if (level === "command" || level === "success" || !text.trim()) continue;
    // Python prints this and a traceback when it cleans up at the end. The work is done by then.
    if (/^Exception ignored in/.test(text)) ignored = true;
    else if (!ignored) lines.push(text.trim().slice(0, MAX_LINE));
    else if (/^(?:\w+\.)*\w*(?:Error|Exception)\b/.test(text)) ignored = false;
  }
  const isError = (line: string) => SAYS_ERROR.test(line) && !HARMLESS.test(line);
  const errors = lines.filter(isError);
  const plain = (line: string) => line.replace(/\d+/g, "0");
  const counts = new Map<string, number>();
  for (const e of errors) counts.set(plain(e), (counts.get(plain(e)) ?? 0) + 1);
  const times = (line: string) => counts.get(plain(line)) ?? 0;
  const text = lines.slice(-3).findLast(isError) ?? errors.findLast((e) => times(e) >= 3);
  if (!text) return null;
  const count = times(text);
  const how = `The program printed this ${count > 1 ? `${count} times` : "at the end"} and carried on as if it had worked, without an error code.`;
  // Many programs catch the error and print only its message.
  const known = diagnose([{ level: "error", text: text.replace(/^(?:Error|ERROR):?\s+/, "RuntimeError: ") }], python);
  if (known.rule !== "other" || known.kind === "untested") return { ...known, cause: `${known.cause} ${how}`, text };
  return { kind: "unknown", rule: "other", title: "The program hides an error", cause: how, fix: "Read the log, then correct the guide or the project. The program should also stop with an error code.", text };
}

/** Explains an install that reached the time limit. pip says so itself when it is still searching for versions. */
/** pytest shows only an F for a test that fails, and says why at the very end. */
export const showsFailedTest = (log: LogLine[]): boolean =>
  log.some((l) => /^\S+\.py [.sxX]*[FE][.sxXFE]*(\s+\[\s*\d+%\])?\s*$|^[.sxX]*[FE][.sxXFE]*\s+\[\s*\d+%\]\s*$|^\S+::\S.* FAILED\b|^test\w* \(.*\.\.\. (FAIL|ERROR)$/.test(l.text));

export function failedTests(command: string): Diagnosis {
  return {
    kind: "unknown",
    rule: "other",
    title: "Some of the project's own tests fail",
    cause: "The tests were still running at the time limit, and at least one had failed by then.",
    fix: "Read the log, then correct the test or the project.",
    text: command,
  };
}

export function diagnoseTimeout(log: LogLine[], command: string, minutes: number, python: string, downloading = false): Diagnosis {
  const searching = log.findLast((l) => /^\s*INFO: (?:pip is still looking at multiple versions of|This is taking longer than usual)/.test(l.text));
  // These lines, without an indent, come after pip has made its choice. From there on it is only slow.
  const chosen = log.some((l) => /^(?:Downloading|Building wheels for|Installing collected packages)\b/.test(l.text));
  if (!searching || chosen)
    return { kind: "untested", rule: "other", title: "This step took too long", cause: `It was ${downloading ? "still downloading when it was " : ""}stopped after ${minutes} minutes.`, fix: "Test it on a faster machine.", text: command };
  const names = log.flatMap((l) => l.text.match(/looking at multiple versions of ([\w.-]+)/)?.[1] ?? []);
  const tried = [...new Set(names)].filter((n) => n !== "to").slice(-3);
  return {
    kind: "guide",
    rule: "no-set",
    python,
    title: "pip finds no set of versions that fit together",
    cause: `The guide leaves many versions open. pip tried one after another${tried.length > 0 ? `, for example of ${tried.join(", ")},` : ""} and was stopped after ${minutes} minutes.`,
    fix: "Name the versions that work together, or a Python version that the pinned packages were made for.",
    text: searching.text.trim(),
  };
}
